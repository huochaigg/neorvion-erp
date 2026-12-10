"""V16：Knowledge 会话幂等与有界历史索引。

Revision ID: 20261210_0013
Revises: 20261024_0012
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "20261210_0013"
down_revision: str | None = "20261024_0012"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("messages", sa.Column("client_request_id", sa.String(length=64), nullable=True))
    op.add_column("messages", sa.Column("regenerate_of_message_id", sa.BigInteger(), nullable=True))
    op.create_index(
        "ix_messages_history_window",
        "messages",
        ["tenant_id", "conversation_id", "status", "id"],
    )
    op.create_index(
        "uq_messages_idempotency",
        "messages",
        ["tenant_id", "conversation_id", "client_request_id", "role"],
        unique=True,
        postgresql_where=sa.text("client_request_id IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_messages_idempotency", table_name="messages")
    op.drop_index("ix_messages_history_window", table_name="messages")
    op.drop_column("messages", "regenerate_of_message_id")
    op.drop_column("messages", "client_request_id")
