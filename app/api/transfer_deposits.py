"""Deposit by bank transfer: staff link + guest page API (alias/CBU and receipt upload)."""
from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.adapters.rate_limiter import SimpleRateLimiter
from app.database import get_db
from app.dependencies.auth import AuthContext, require_permission
from app.models.audit_log import AuditActionEnum
from app.models.hotel_config import HotelConfiguration
from app.services import audit_log_service
from app.services import transfer_deposit_service as transfer
from app.services.payment_proof_service import (
    PaymentProofError,
    list_transfer_proofs,
    recover_failed_transfer_proof_commit,
    submit_transfer_proof,
)
from app.services.permission_service import PERMISSION_CASH_OPERATE
from app.services.reservation_service import get_reservation_by_id
from app.services.tenant_context import set_tenant_hotel_context

router = APIRouter(tags=["Transfer deposits"])

# Per reservation: a shared link cannot flood storage with receipts.
_upload_limiter = SimpleRateLimiter("public_transfer_deposit_upload", limit=5, window_seconds=60 * 60)


class TransferDepositLinkRead(BaseModel):
    url: str
    message: str
    whatsapp_url: Optional[str] = None
    amount: Decimal
    currency: str


class PublicBankAccount(BaseModel):
    alias: Optional[str] = None
    cbu: Optional[str] = None
    holder: Optional[str] = None
    bank: Optional[str] = None


class PublicProofRead(BaseModel):
    amount: Decimal
    status: str
    created_at: datetime


class PublicTransferDepositRead(BaseModel):
    hotel_name: str
    guest_first_name: Optional[str] = None
    check_in_date: date
    check_out_date: date
    currency: str
    amount_due: Decimal
    is_deposit: bool
    can_pay: bool
    account: Optional[PublicBankAccount] = None
    proofs: list[PublicProofRead] = []


class PublicProofUpload(BaseModel):
    amount: Decimal = Field(gt=0)
    image_base64: str = Field(min_length=1)
    original_filename: Optional[str] = Field(default=None, max_length=255)


def _hotel(db: Session, hotel_id: int) -> HotelConfiguration | None:
    return db.query(HotelConfiguration).filter(HotelConfiguration.id == hotel_id).first()


@router.post("/api/reservations/{reservation_id}/transfer-deposit-link", response_model=TransferDepositLinkRead)
def create_transfer_deposit_link(
    reservation_id: int,
    db: Session = Depends(get_db),
    context: AuthContext = Depends(require_permission(PERMISSION_CASH_OPERATE)),
):
    """Signed guest link + WhatsApp text. Staff sends it from their own WhatsApp (wa.me)."""
    reservation = get_reservation_by_id(db, reservation_id, context.hotel_id)
    if reservation is None:
        raise HTTPException(status_code=404, detail="No se encontró la reserva.")
    hotel = _hotel(db, context.hotel_id)
    if not transfer.account_ready(hotel):
        raise HTTPException(
            status_code=409,
            detail="Activá la transferencia y cargá el alias o el CBU en Configuración del hotel.",
        )
    if not transfer.can_pay(reservation, hotel):
        raise HTTPException(status_code=409, detail="La reserva no tiene saldo para cobrar por transferencia.")
    url = transfer.guest_url(transfer.issue_token(reservation))
    message = transfer.whatsapp_message(
        hotel_name=hotel.hotel_name or "el hotel",
        guest_first_name=reservation.guest.first_name if reservation.guest else None,
        reservation=reservation,
        url=url,
    )
    audit_log_service.safe_create_audit_log(
        db,
        hotel_id=context.hotel_id,
        table_name="reservations",
        record_id=reservation.id,
        action=AuditActionEnum.UPDATE,
        actor_user_id=context.user_id,
        payload_after={"source": "transfer_deposit_link"},
    )
    db.commit()
    amount, _is_deposit = transfer.amount_due(reservation)
    return TransferDepositLinkRead(
        url=url,
        message=message,
        whatsapp_url=transfer.whatsapp_url(reservation.guest.phone if reservation.guest else None, message),
        amount=amount,
        currency=reservation.currency_code or "ARS",
    )


def _load(db: Session, token: str):
    try:
        hotel_id, reservation_id = transfer.parse_token(token)
    except transfer.TransferDepositError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    set_tenant_hotel_context(db, hotel_id)
    reservation = get_reservation_by_id(db, reservation_id, hotel_id)
    if reservation is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Reserva no encontrada")
    return reservation, _hotel(db, hotel_id)


def _read(db: Session, reservation, hotel) -> PublicTransferDepositRead:
    amount, is_deposit = transfer.amount_due(reservation)
    payable = transfer.can_pay(reservation, hotel)
    proofs = list_transfer_proofs(db, hotel_id=reservation.hotel_id, reservation_id=reservation.id)
    return PublicTransferDepositRead(
        hotel_name=(hotel.hotel_name if hotel else None) or "el hotel",
        guest_first_name=reservation.guest.first_name if reservation.guest else None,
        check_in_date=reservation.check_in_date,
        check_out_date=reservation.check_out_date,
        currency=reservation.currency_code or "ARS",
        amount_due=amount,
        is_deposit=is_deposit,
        can_pay=payable,
        # The account is only shown while there is something to pay.
        account=PublicBankAccount(
            alias=hotel.bank_transfer_alias,
            cbu=hotel.bank_transfer_cbu,
            holder=hotel.bank_transfer_holder,
            bank=hotel.bank_transfer_bank,
        ) if payable else None,
        proofs=[PublicProofRead(amount=p.amount, status=p.status, created_at=p.created_at) for p in proofs],
    )


@router.get("/api/public/transfer-deposits/{token}", response_model=PublicTransferDepositRead)
def read_transfer_deposit(token: str, db: Session = Depends(get_db)):
    reservation, hotel = _load(db, token)
    return _read(db, reservation, hotel)


@router.post("/api/public/transfer-deposits/{token}/proof", response_model=PublicTransferDepositRead)
def upload_transfer_proof(token: str, payload: PublicProofUpload, db: Session = Depends(get_db)):
    reservation, hotel = _load(db, token)
    if not transfer.can_pay(reservation, hotel):
        raise HTTPException(status_code=409, detail="Esta reserva no tiene saldo para pagar por transferencia.")
    if not _upload_limiter.allow(f"{reservation.hotel_id}:{reservation.id}", db=db):
        db.rollback()
        raise HTTPException(status_code=429, detail="Demasiados intentos, probá en un rato.")
    try:
        proof = submit_transfer_proof(
            db,
            hotel_id=reservation.hotel_id,
            reservation_id=reservation.id,
            amount=payload.amount,
            image_base64=payload.image_base64,
            original_filename=payload.original_filename,
            submitted_by_user_id=None,
        )
    except PaymentProofError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    # ponytail: no staff notification; the pending receipt shows in the reservation. Add a NotificationService alert if reception misses them.
    try:
        db.commit()
    except Exception as exc:
        recovered, _resolved = recover_failed_transfer_proof_commit(db, proof)
        if recovered is None:
            raise HTTPException(status_code=503, detail="No se pudo guardar el comprobante. Probá de nuevo.") from exc
    else:
        proof.__dict__.pop("_uncommitted_object_key", None)
    reservation, hotel = _load(db, token)
    return _read(db, reservation, hotel)
