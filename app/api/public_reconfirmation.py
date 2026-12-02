"""Guest-facing reconfirmation page API (no login; the signed link is the credential)."""
from __future__ import annotations

from datetime import date, datetime
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from app.adapters.rate_limiter import SimpleRateLimiter
from app.database import get_db
from app.models.hotel_config import HotelConfiguration
from app.schemas.reservation import _normalize_arrival_time_hint
from app.services import reservation_reconfirmation_service as reconfirmation
from app.services.reservation_service import get_reservation_by_id
from app.services.tenant_context import set_tenant_hotel_context

router = APIRouter(prefix="/api/public/reconfirmations", tags=["Public Reconfirmation"])

# Per reservation, so one shared link cannot be used to flood the audit log.
_answer_limiter = SimpleRateLimiter("public_reconfirmation_answer", limit=10, window_seconds=15 * 60)


class PublicReconfirmationRead(BaseModel):
    hotel_name: str
    guest_first_name: Optional[str] = None
    check_in_date: date
    check_out_date: date
    status: str
    can_respond: bool
    response: Optional[str] = None
    responded_at: Optional[datetime] = None
    arrival_time_hint: Optional[str] = None


class PublicReconfirmationAnswer(BaseModel):
    response: Literal["arriving", "change_requested", "cancel_requested"]
    arrival_time: Optional[str] = None
    note: Optional[str] = Field(default=None, max_length=300)

    @field_validator("arrival_time", mode="before")
    @classmethod
    def _arrival_time(cls, value: object) -> str | None:
        return _normalize_arrival_time_hint(value)


def _load(db: Session, token: str, *, for_update: bool = False):
    try:
        hotel_id, reservation_id = reconfirmation.parse_token(token)
    except reconfirmation.ReconfirmationError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    set_tenant_hotel_context(db, hotel_id)
    reservation = get_reservation_by_id(db, reservation_id, hotel_id, for_update=for_update)
    if reservation is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Reserva no encontrada")
    return reservation


def _read(db: Session, reservation) -> PublicReconfirmationRead:
    hotel = db.query(HotelConfiguration).filter(HotelConfiguration.id == reservation.hotel_id).first()
    guest = reservation.guest
    return PublicReconfirmationRead(
        hotel_name=(hotel.hotel_name if hotel else None) or "el hotel",
        guest_first_name=guest.first_name if guest else None,
        check_in_date=reservation.check_in_date,
        check_out_date=reservation.check_out_date,
        status=getattr(reservation.status, "value", reservation.status),
        can_respond=reconfirmation.can_respond(reservation),
        response=reservation.reconfirmation_response,
        responded_at=reservation.reconfirmation_responded_at,
        arrival_time_hint=reservation.arrival_time_hint,
    )


@router.get("/{token}", response_model=PublicReconfirmationRead)
def read_reconfirmation(token: str, db: Session = Depends(get_db)):
    return _read(db, _load(db, token))


@router.post("/{token}", response_model=PublicReconfirmationRead)
def answer_reconfirmation(token: str, payload: PublicReconfirmationAnswer, db: Session = Depends(get_db)):
    reservation = _load(db, token, for_update=True)
    if not _answer_limiter.allow(f"{reservation.hotel_id}:{reservation.id}", db=db):
        db.rollback()
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Demasiados intentos, probá en unos minutos")
    try:
        reconfirmation.record_response(
            db,
            reservation,
            response=payload.response,
            arrival_time=payload.arrival_time,
            note=payload.note,
        )
    except reconfirmation.ReconfirmationError as exc:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    db.commit()
    db.refresh(reservation)
    return _read(db, reservation)
