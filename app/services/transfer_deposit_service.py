"""Deposit by bank transfer: a signed guest link that shows the hotel's account
and takes the transfer receipt.

No payment provider is involved: the guest transfers from their own bank app to
the hotel's alias/CBU and uploads the receipt. The receipt becomes a pending
PaymentProof that reception approves or rejects with the existing flow, which
is what records the payment. The PMS never holds or moves money.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
from datetime import date
from decimal import Decimal
from urllib.parse import quote

from app.config import get_settings
from app.models.hotel_config import HotelConfiguration
from app.models.reservation import Reservation, ReservationStatusEnum

# ponytail: same HMAC link shape as reservation_reconfirmation_service with its own purpose; merge both into one signer once the two features land.
_TOKEN_PREFIX = "transfer-deposit:v1"
_PAYABLE_STATUSES = {
    ReservationStatusEnum.PENDING.value,
    ReservationStatusEnum.DEPOSIT_PAID.value,
}


class TransferDepositError(Exception):
    """Invalid, tampered or expired link, or nothing to pay by transfer."""


def _secret() -> bytes:
    settings = get_settings()
    value = getattr(settings, "SIGNED_TOKEN_SECRET", None) or settings.JWT_SECRET or "change-me"
    return value.encode("utf-8")


def _signature(body: str) -> str:
    digest = hmac.new(_secret(), f"{_TOKEN_PREFIX}:{body}".encode("utf-8"), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest[:16]).decode("ascii").rstrip("=")


def issue_token(reservation: Reservation) -> str:
    """Link valid until the scheduled check-out day."""
    body = f"{reservation.hotel_id}.{reservation.id}.{reservation.check_out_date.toordinal()}"
    return f"{body}.{_signature(body)}"


def parse_token(token: str, *, today: date | None = None) -> tuple[int, int]:
    parts = (token or "").strip().split(".")
    if len(parts) != 4:
        raise TransferDepositError("Link inválido")
    body = ".".join(parts[:3])
    if not hmac.compare_digest(_signature(body), parts[3]):
        raise TransferDepositError("Link inválido")
    try:
        hotel_id, reservation_id, expires = (int(part) for part in parts[:3])
    except ValueError as exc:
        raise TransferDepositError("Link inválido") from exc
    if (today or date.today()).toordinal() > expires:
        raise TransferDepositError("Este link ya venció")
    return hotel_id, reservation_id


def guest_url(token: str) -> str:
    # Fragment, not query: the token never reaches server or proxy logs.
    base = (get_settings().FRONTEND_URL or "").rstrip("/")
    return f"{base}/pagar-sena#t={token}"


def account_ready(hotel: HotelConfiguration | None) -> bool:
    return bool(hotel and hotel.enable_bank_transfer and (hotel.bank_transfer_alias or hotel.bank_transfer_cbu))


def _decimal(value) -> Decimal:
    return Decimal(str(value)) if value is not None else Decimal("0")


def amount_due(reservation: Reservation) -> tuple[Decimal, bool]:
    """What the guest should transfer now, and whether it is the deposit (seña) or the balance."""
    balance = reservation.balance_due
    pending_deposit = _decimal(reservation.deposit_amount) - _decimal(reservation.amount_paid)
    if pending_deposit > 0:
        return min(pending_deposit, balance), True
    return balance, False


def can_pay(reservation: Reservation, hotel: HotelConfiguration | None) -> bool:
    status = getattr(reservation.status, "value", reservation.status)
    return status in _PAYABLE_STATUSES and reservation.balance_due > 0 and account_ready(hotel)


def _money(amount: Decimal, currency: str | None) -> str:
    whole = f"{amount:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    if whole.endswith(",00"):
        whole = whole[:-3]
    return f"{'US$' if (currency or 'ARS').upper() == 'USD' else '$'} {whole}"


def whatsapp_message(*, hotel_name: str, guest_first_name: str | None, reservation: Reservation, url: str) -> str:
    amount, is_deposit = amount_due(reservation)
    greeting = f"Hola {guest_first_name.strip()}" if guest_first_name and guest_first_name.strip() else "Hola"
    concept = "la seña" if is_deposit else "el saldo"
    return (
        f"{greeting}, te escribimos de {hotel_name}. Para tu reserva del "
        f"{reservation.check_in_date.strftime('%d/%m')} al {reservation.check_out_date.strftime('%d/%m')}, "
        f"transferí {concept} de {_money(amount, reservation.currency_code)} y subí el comprobante acá: {url}"
    )


def whatsapp_url(phone: str | None, message: str) -> str | None:
    digits = "".join(ch for ch in (phone or "") if ch.isdigit())
    if len(digits) < 8:
        return None
    return f"https://wa.me/{digits}?text={quote(message)}"
