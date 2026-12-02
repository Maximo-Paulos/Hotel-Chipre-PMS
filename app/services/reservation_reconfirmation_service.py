"""Pre-arrival reconfirmation: a signed guest link with three answers.

Reception sends the link (WhatsApp) a few days before arrival. The guest
answers "arriving" (optionally with an arrival time), "change_requested" or
"cancel_requested". Change and cancel are *requests*: nothing is cancelled or
moved automatically, so cancellation policy, refunds and availability keep
going through the existing reception flows.

The token carries hotel id, reservation id and an expiry day, signed with
HMAC-SHA256; no token table is needed and RLS tenant context is set from the
verified hotel id.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
from datetime import date, datetime, timezone
from urllib.parse import quote

from sqlalchemy.orm import Session

from app.config import get_settings
from app.models.audit_log import AuditActionEnum
from app.models.reservation import Reservation, ReservationStatusEnum
from app.services import audit_log_service

RESPONSES = ("arriving", "change_requested", "cancel_requested")
# A guest can still answer (or change the answer) while the booking is open.
_RESPONDABLE_STATUSES = {
    ReservationStatusEnum.PENDING.value,
    ReservationStatusEnum.DEPOSIT_PAID.value,
    ReservationStatusEnum.FULLY_PAID.value,
}
_TOKEN_PREFIX = "reservation-reconfirmation:v1"


class ReconfirmationError(Exception):
    """Invalid, tampered or expired link, or a reservation that cannot answer."""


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
        raise ReconfirmationError("Link inválido")
    body = ".".join(parts[:3])
    if not hmac.compare_digest(_signature(body), parts[3]):
        raise ReconfirmationError("Link inválido")
    try:
        hotel_id, reservation_id, expires = (int(part) for part in parts[:3])
    except ValueError as exc:
        raise ReconfirmationError("Link inválido") from exc
    if (today or date.today()).toordinal() > expires:
        raise ReconfirmationError("Este link ya venció")
    return hotel_id, reservation_id


def guest_url(token: str) -> str:
    # Fragment, not query: the token never reaches server or proxy logs.
    base = (get_settings().FRONTEND_URL or "").rstrip("/")
    return f"{base}/reconfirmar#t={token}"


def _status_value(reservation: Reservation) -> str:
    return getattr(reservation.status, "value", reservation.status)


def can_respond(reservation: Reservation) -> bool:
    return _status_value(reservation) in _RESPONDABLE_STATUSES


def whatsapp_message(*, hotel_name: str, guest_first_name: str | None, check_in: date, url: str) -> str:
    greeting = f"Hola {guest_first_name.strip()}" if guest_first_name and guest_first_name.strip() else "Hola"
    return (
        f"{greeting}, te escribimos de {hotel_name}. Te esperamos el {check_in.strftime('%d/%m')}. "
        f"¿Nos confirmás tu llegada? Tocá el link y elegí Llego, Cambio de fecha o Cancelo: {url}"
    )


def whatsapp_url(phone: str | None, message: str) -> str | None:
    digits = "".join(ch for ch in (phone or "") if ch.isdigit())
    if len(digits) < 8:
        return None
    return f"https://wa.me/{digits}?text={quote(message)}"


def mark_sent(db: Session, reservation: Reservation, *, actor_user_id: int | None) -> None:
    before = audit_log_service.model_snapshot(reservation)
    reservation.reconfirmation_sent_at = datetime.now(timezone.utc).replace(tzinfo=None)
    db.flush()
    audit_log_service.safe_create_audit_log(
        db,
        hotel_id=reservation.hotel_id,
        table_name="reservations",
        record_id=reservation.id,
        action=AuditActionEnum.UPDATE,
        actor_user_id=actor_user_id,
        payload_before=before,
        payload_after={**(audit_log_service.model_snapshot(reservation) or {}), "source": "reconfirmation_link"},
    )


def record_response(
    db: Session,
    reservation: Reservation,
    *,
    response: str,
    arrival_time: str | None,
    note: str | None,
) -> None:
    if response not in RESPONSES:
        raise ReconfirmationError("Respuesta inválida")
    if not can_respond(reservation):
        raise ReconfirmationError("Esta reserva ya no admite respuestas")
    before = audit_log_service.model_snapshot(reservation)
    reservation.reconfirmation_response = response
    reservation.reconfirmation_responded_at = datetime.now(timezone.utc).replace(tzinfo=None)
    reservation.reconfirmation_note = (note or "").strip()[:300] or None
    if response == "arriving" and arrival_time:
        reservation.arrival_time_hint = arrival_time
    # Staff screens holding the old version must refresh before editing.
    reservation.version = (reservation.version or 0) + 1
    db.flush()
    # ponytail: no realtime event; reception sees the answer on next drawer load. Publish a domain event if staff ask for live updates.
    audit_log_service.safe_create_audit_log(
        db,
        hotel_id=reservation.hotel_id,
        table_name="reservations",
        record_id=reservation.id,
        action=AuditActionEnum.UPDATE,
        actor_user_id=None,
        payload_before=before,
        payload_after={**(audit_log_service.model_snapshot(reservation) or {}), "source": "guest_reconfirmation"},
    )
