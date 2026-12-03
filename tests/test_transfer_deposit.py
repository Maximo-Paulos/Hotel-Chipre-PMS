"""Deposit by bank transfer: hotel account settings, signed guest link, guest receipt upload."""
from __future__ import annotations

import base64
from datetime import date, timedelta
from decimal import Decimal
from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from pydantic import ValidationError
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
from app.models.payment_proof import PaymentProof
from app.models.reservation import Reservation, ReservationSourceEnum, ReservationStatusEnum
from app.models.room import RoomCategory
from app.models.user import User
from app.schemas.hotel_config import HotelConfigUpdate
from app.services import transfer_deposit_service as transfer
from app.services.payment_proof_service import approve_transfer_proof

HOTEL_A, HOTEL_B = 1, 2
CHECK_IN = date.today() + timedelta(days=10)


def _png() -> str:
    output = BytesIO()
    Image.new("RGB", (4, 4), color=(20, 80, 120)).save(output, format="PNG")
    return base64.b64encode(output.getvalue()).decode("ascii")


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
        HotelConfiguration(
            id=HOTEL_A, hotel_name="Hotel Chipre", subscription_active=True, enable_bank_transfer=True,
            bank_transfer_alias="hotel.chipre.mp", bank_transfer_cbu="0000003100012345678901",
            bank_transfer_holder="Hotel Chipre SRL", bank_transfer_bank="Banco Nación",
        ),
        HotelConfiguration(id=HOTEL_B, hotel_name="Hotel B", subscription_active=True),
        User(id=HOTEL_A, email="owner-a@test.com", password_hash="x", is_active=True, is_verified=True),
    ])
    db.flush()
    db.add(HotelMembership(hotel_id=HOTEL_A, user_id=HOTEL_A, role="owner", status="active"))

    def reservation(hotel_id: int, tag: str) -> Reservation:
        cat = RoomCategory(hotel_id=hotel_id, name=f"Std {tag}", code=f"STD-{tag}", base_price_per_night=50000, max_occupancy=2)
        guest = Guest(hotel_id=hotel_id, first_name="Ana", last_name=tag, phone="+54 9 223 555-1234", terms_accepted=True)
        db.add_all([cat, guest])
        db.flush()
        res = Reservation(
            confirmation_code=f"RES-{tag}", hotel_id=hotel_id, guest_id=guest.id, category_id=cat.id,
            check_in_date=CHECK_IN, check_out_date=CHECK_IN + timedelta(days=2),
            total_amount=Decimal("100000.00"), amount_paid=Decimal("0.00"), deposit_amount=Decimal("30000.00"),
            currency_code="ARS", source=ReservationSourceEnum.DIRECT, status=ReservationStatusEnum.PENDING,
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


def test_bank_account_settings_are_validated():
    ok = HotelConfigUpdate(bank_transfer_alias=" hotel.chipre.mp ", bank_transfer_cbu="0000003100 0123456789-01")
    assert ok.bank_transfer_alias == "hotel.chipre.mp"
    assert ok.bank_transfer_cbu == "0000003100012345678901"
    assert HotelConfigUpdate(bank_transfer_alias="  ", bank_transfer_cbu="").bank_transfer_alias is None
    with pytest.raises(ValidationError):
        HotelConfigUpdate(bank_transfer_alias="abc")
    with pytest.raises(ValidationError):
        HotelConfigUpdate(bank_transfer_cbu="123")


def test_token_rejects_tampering_and_expiry(env):
    _client, _db, res_a, _res_b = env
    token = transfer.issue_token(res_a)
    assert transfer.parse_token(token) == (HOTEL_A, res_a.id)
    hotel, res_id, expires, sig = token.split(".")
    with pytest.raises(transfer.TransferDepositError):
        transfer.parse_token(f"{hotel}.{int(res_id) + 1}.{expires}.{sig}")
    with pytest.raises(transfer.TransferDepositError):
        transfer.parse_token(token, today=res_a.check_out_date + timedelta(days=1))


def test_staff_link_asks_for_the_deposit(env):
    client, _db, res_a, _res_b = env
    response = client.post(f"/api/reservations/{res_a.id}/transfer-deposit-link", headers={"X-Hotel-Id": str(HOTEL_A)})
    assert response.status_code == 200, response.text
    body = response.json()
    assert "/pagar-sena#t=" in body["url"]
    assert Decimal(body["amount"]) == Decimal("30000.00")
    assert "la seña de $ 30.000" in body["message"]
    assert body["whatsapp_url"].startswith("https://wa.me/5492235551234?text=")


def test_staff_link_requires_a_configured_account(env):
    client, db, res_a, _res_b = env
    hotel = db.get(HotelConfiguration, HOTEL_A)
    hotel.bank_transfer_alias = None
    hotel.bank_transfer_cbu = None
    db.commit()
    response = client.post(f"/api/reservations/{res_a.id}/transfer-deposit-link", headers={"X-Hotel-Id": str(HOTEL_A)})
    assert response.status_code == 409


def test_staff_cannot_link_other_hotel(env):
    client, _db, _res_a, res_b = env
    response = client.post(f"/api/reservations/{res_b.id}/transfer-deposit-link", headers={"X-Hotel-Id": str(HOTEL_A)})
    assert response.status_code == 404


def test_guest_sees_account_and_uploads_receipt_then_staff_approves(env):
    client, db, res_a, _res_b = env
    token = transfer.issue_token(res_a)

    read = client.get(f"/api/public/transfer-deposits/{token}")
    assert read.status_code == 200, read.text
    data = read.json()
    assert data["can_pay"] is True and data["is_deposit"] is True
    assert Decimal(data["amount_due"]) == Decimal("30000.00")
    assert data["account"]["alias"] == "hotel.chipre.mp"
    assert data["proofs"] == []
    assert "phone" not in str(data) and "RES-A" not in str(data)

    upload = client.post(
        f"/api/public/transfer-deposits/{token}/proof",
        json={"amount": "30000", "image_base64": _png(), "original_filename": "comprobante.png"},
    )
    assert upload.status_code == 200, upload.text
    assert upload.json()["proofs"][0]["status"] == "pending"

    proof = db.query(PaymentProof).filter_by(reservation_id=res_a.id).one()
    assert proof.submitted_by_user_id is None
    approve_transfer_proof(db, hotel_id=HOTEL_A, proof_id=proof.id, reviewed_by_user_id=HOTEL_A)
    db.commit()
    db.refresh(res_a)
    assert res_a.amount_paid == Decimal("30000.00")

    after = client.get(f"/api/public/transfer-deposits/{token}").json()
    assert after["proofs"][0]["status"] == "approved"
    assert after["is_deposit"] is False and Decimal(after["amount_due"]) == Decimal("70000.00")


def test_guest_cannot_overpay_or_upload_garbage(env):
    client, _db, res_a, _res_b = env
    token = transfer.issue_token(res_a)
    too_much = client.post(f"/api/public/transfer-deposits/{token}/proof", json={"amount": "200000", "image_base64": _png()})
    assert too_much.status_code == 400
    not_image = base64.b64encode(b"#!/bin/sh\necho hi\n").decode("ascii")
    garbage = client.post(f"/api/public/transfer-deposits/{token}/proof", json={"amount": "1000", "image_base64": not_image})
    assert garbage.status_code == 400
    assert client.get("/api/public/transfer-deposits/1.1.999999.forged").status_code == 404


def test_closed_reservation_hides_the_account(env):
    client, db, res_a, _res_b = env
    res_a.status = ReservationStatusEnum.CANCELLED
    db.commit()
    token = transfer.issue_token(res_a)
    data = client.get(f"/api/public/transfer-deposits/{token}").json()
    assert data["can_pay"] is False and data["account"] is None
    upload = client.post(f"/api/public/transfer-deposits/{token}/proof", json={"amount": "1000", "image_base64": _png()})
    assert upload.status_code == 409
