"""Hotel bank account shown to guests paying a transfer deposit.

Revision ID: 20261202_bank_transfer_deposit
Revises: 20261202_reservation_reconfirmation
Create Date: 2026-12-02

Additive and nullable: hotels without an account keep working as before.
"""
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "20261202_bank_transfer_deposit"
down_revision: Union[str, None] = "20261202_reservation_reconfirmation"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("hotel_configuration", sa.Column("bank_transfer_alias", sa.String(length=20), nullable=True))
    op.add_column("hotel_configuration", sa.Column("bank_transfer_cbu", sa.String(length=22), nullable=True))
    op.add_column("hotel_configuration", sa.Column("bank_transfer_holder", sa.String(length=120), nullable=True))
    op.add_column("hotel_configuration", sa.Column("bank_transfer_bank", sa.String(length=80), nullable=True))


def downgrade() -> None:
    op.drop_column("hotel_configuration", "bank_transfer_bank")
    op.drop_column("hotel_configuration", "bank_transfer_holder")
    op.drop_column("hotel_configuration", "bank_transfer_cbu")
    op.drop_column("hotel_configuration", "bank_transfer_alias")
