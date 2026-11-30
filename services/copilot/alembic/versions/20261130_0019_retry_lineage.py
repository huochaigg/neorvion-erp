"""Store the original assistant message for a new retry execution.

Revision ID: 20261130_0019
Revises: 20261128_0018
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "20261130_0019"
down_revision: str | None = "20261128_0018"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("copilot_messages", sa.Column("retry_of_message_id", sa.BigInteger()))
    op.create_foreign_key(
        "fk_copilot_messages_retry_tenant", "copilot_messages", "copilot_messages",
        ["tenant_id", "retry_of_message_id"], ["tenant_id", "id"],
    )


def downgrade() -> None:
    op.drop_constraint("fk_copilot_messages_retry_tenant", "copilot_messages", type_="foreignkey")
    op.drop_column("copilot_messages", "retry_of_message_id")
