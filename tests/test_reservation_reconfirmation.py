"""Pre-arrival reconfirmation: signed guest link, staff link creation, guest answers."""
from __future__ import annotations

from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401  (register all mappers before create_all)
from app.database import Base, get_db
from app.dependencies.auth import AuthContext, get_auth_context
from app.main import app as fastapi_app
from app.models.guest import Guest
from app.models.hotel_config import HotelConfiguration
from app.models.hotel_membership import HotelMembership
from app.models.reservation import Reservation, ReservationSourceEnum, ReservationStatusEnum
from app.models.room import RoomCategory
from app.models.user import User
from app.services import reservation_reconfirmation_service as reconfirmation

HOTEL_A, HOTEL_B = 1, 2
CHECK_IN = date.today() + timedelta(days=3)


@pytest.fixture
def env():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)

    @event.listens_for(engine, "connect")
    def _fk_on(dbapi_connection, _record):
        cur = dbapi_connection.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    Base.metadata.create_all(bind=engine)
    db = sessionmaker(autocommit=False, autoflush=False, bind=engine)()
    db.add_all([
        HotelConfiguration(id=HOTEL_A, hotel_name="Hotel Chipre", subscription_active=True),
        HotelConfiguration(id=HOTEL_B, hotel_name="Hotel B", subscription_active=True),
        User(id=HOTEL_A, email="owner-a@test.com", password_hash="x", is_active=True, is_verified=True),
    ])
    db.flush()
    db.add(HotelMembership(hotel_id=HOTEL_A, user_id=HOTEL_A, role="owner", status="active"))

    def reservation(hotel_id: int, tag: str, phone: str | None = "+54 9 11 5555-1234") -> Reservation:
        cat = RoomCategory(hotel_id=hotel_id, name=f"Std {tag}", code=f"STD-{tag}", base_price_per_night=100, max_occupancy=2)
        guest = Guest(hotel_id=hotel_id, first_name="Ana", last_name=tag, phone=phone, terms_accepted=True)
        db.add_all([cat, guest])
        db.flush()
        res = Reservation(
            confirmation_code=f"RES-{tag}", hotel_id=hotel_id, guest_id=guest.id, category_id=cat.id,
            check_in_date=CHECK_IN, check_out_date=CHECK_IN + timedelta(days=2),
            total_amount=200, amount_paid=0, deposit_amount=0,
            source=ReservationSourceEnum.DIRECT, status=ReservationStatusEnum.PENDING,
        )
        db.add(res)
        db.flush()
        return res

    res_b = reservation(HOTEL_B, "B")
    res_a = reservation(HOTEL_A, "A")
    db.commit()

    def override_get_db():
        yield db

    def override_auth():
        return AuthContext(
            hotel_id=HOTEL_A, user_id=HOTEL_A, user_email="owner-a@test.com",
            user_role="owner", is_verified=True, permissions=set(),
        )

    fastapi_app.dependency_overrides[get_db] = override_get_db
    fastapi_app.dependency_overrides[get_auth_context] = override_auth
    try:
        yield TestClient(fastapi_app), db, res_a, res_b
    finally:
        fastapi_app.dependency_overrides.clear()
        db.close()
        engine.dispose()


def _token_from(url: str) -> str:
    assert "#t=" in url
    return url.split("#t=", 1)[1]


def test_token_rejects_tampering_and_expiry(env):
    _client, _db, res_a, _res_b = env
    token = reconfirmation.issue_token(res_a)
    assert reconfirmation.parse_token(token) == (HOTEL_A, res_a.id)

    hotel, res_id, expires, sig = token.split(".")
    with pytest.raises(reconfirmation.ReconfirmationError):
        reconfirmation.parse_token(f"{hotel}.{res_id}.{int(expires) + 30}.{sig}")
    with pytest.raises(reconfirmation.ReconfirmationError):
        reconfirmation.parse_token(token, today=res_a.check_out_date + timedelta(days=1))
    with pytest.raises(reconfirmation.ReconfirmationError):
        reconfirmation.parse_token("garbage")


def test_staff_link_marks_sent_and_builds_whatsapp(env):
    client, db, res_a, _res_b = env
    response = client.post(f"/api/reservations/{res_a.id}/reconfirmation-link", headers={"X-Hotel-Id": str(HOTEL_A)})
    assert response.status_code == 200, response.text
    body = response.json()
    assert "/reconfirmar#t=" in body["url"]
    assert "Hotel Chipre" in body["message"] and "Ana" in body["message"]
    assert body["whatsapp_url"].startswith("https://wa.me/5491155551234?text=")
    db.refresh(res_a)
    assert res_a.reconfirmation_sent_at is not None


def test_staff_cannot_create_link_for_other_hotel(env):
    client, _db, _res_a, res_b = env
    response = client.post(f"/api/reservations/{res_b.id}/reconfirmation-link", headers={"X-Hotel-Id": str(HOTEL_A)})
    assert response.status_code == 404


def test_guest_reads_and_answers_arriving(env):
    client, db, res_a, _res_b = env
    token = reconfirmation.issue_token(res_a)
    version_before = res_a.version

    read = client.get(f"/api/public/reconfirmations/{token}")
    assert read.status_code == 200, read.text
    assert read.json()["hotel_name"] == "Hotel Chipre"
    assert read.json()["guest_first_name"] == "Ana"
    assert read.json()["can_respond"] is True
    assert "phone" not in read.json() and "last_name" not in read.json()

    answer = client.post(f"/api/public/reconfirmations/{token}", json={"response": "arriving", "arrival_time": "18:30"})
    assert answer.status_code == 200, answer.text
    assert answer.json()["response"] == "arriving"
    db.refresh(res_a)
    assert res_a.arrival_time_hint == "18:30"
    assert res_a.reconfirmation_responded_at is not None
    assert res_a.version == version_before + 1


def test_cancel_request_never_cancels_by_itself(env):
    client, db, res_a, _res_b = env
    token = reconfirmation.issue_token(res_a)
    answer = client.post(
        f"/api/public/reconfirmations/{token}",
        json={"response": "cancel_requested", "note": "Se nos complicó el viaje"},
    )
    assert answer.status_code == 200, answer.text
    db.refresh(res_a)
    assert res_a.reconfirmation_response == "cancel_requested"
    assert res_a.reconfirmation_note == "Se nos complicó el viaje"
    assert getattr(res_a.status, "value", res_a.status) == "pending"


def test_closed_reservation_cannot_answer(env):
    client, db, res_a, _res_b = env
    res_a.status = ReservationStatusEnum.CANCELLED
    db.commit()
    token = reconfirmation.issue_token(res_a)
    assert client.get(f"/api/public/reconfirmations/{token}").json()["can_respond"] is False
    assert client.post(f"/api/public/reconfirmations/{token}", json={"response": "arriving"}).status_code == 409


def test_invalid_answers_are_rejected(env):
    client, _db, res_a, _res_b = env
    token = reconfirmation.issue_token(res_a)
    assert client.post(f"/api/public/reconfirmations/{token}", json={"response": "maybe"}).status_code == 422
    assert client.post(f"/api/public/reconfirmations/{token}", json={"response": "arriving", "arrival_time": "25:99"}).status_code == 422
    assert client.get("/api/public/reconfirmations/1.1.999999.forged").status_code == 404
