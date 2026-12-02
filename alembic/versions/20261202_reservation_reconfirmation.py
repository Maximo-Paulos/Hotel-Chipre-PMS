"""Pre-arrival reconfirmation fields on reservations.

Revision ID: 20261202_reservation_reconfirmation
Revises: 20261108_queue_manual_allocation_runs
Create Date: 2026-12-02

Additive and nullable: existing reservations simply have no reconfirmation.
"""
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "20261202_reservation_reconfirmation"
down_revision: Union[str, None] = "20261108_queue_manual_allocation_runs"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_CHECK_NAME = "ck_reservation_reconfirmation_response"
_CHECK_SQL = (
    "reconfirmation_response IS NULL OR reconfirmation_response IN "
    "('arriving', 'change_requested', 'cancel_requested')"
)


def upgrade() -> None:
    op.add_column("reservations", sa.Column("reconfirmation_sent_at", sa.DateTime(), nullable=True))
    op.add_column("reservations", sa.Column("reconfirmation_response", sa.String(length=20), nullable=True))
    op.add_column("reservations", sa.Column("reconfirmation_responded_at", sa.DateTime(), nullable=True))
    op.add_column("reservations", sa.Column("reconfirmation_note", sa.String(length=300), nullable=True))
    # SQLite cannot add a CHECK to an existing table without a rebuild; the API
    # validates the value there. PostgreSQL (production) enforces it.
    if op.get_bind().dialect.name == "postgresql":
        op.create_check_constraint(_CHECK_NAME, "reservations", _CHECK_SQL)


def downgrade() -> None:
    if op.get_bind().dialect.name == "postgresql":
        op.drop_constraint(_CHECK_NAME, "reservations", type_="check")
    op.drop_column("reservations", "reconfirmation_note")
    op.drop_column("reservations", "reconfirmation_responded_at")
    op.drop_column("reservations", "reconfirmation_response")
    op.drop_column("reservations", "reconfirmation_sent_at")
