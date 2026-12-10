"""V16：答案快照序号与同会话/同 Skill 复合归属约束。

Revision ID: 20261210_0020
Revises: 20261130_0019

升级前只读审计（不得擅自删除或改租户）：

    SELECT tenant_id, conversation_id, message_id
    FROM copilot_tool_runs t
    WHERE NOT EXISTS (
      SELECT 1 FROM copilot_messages m
      WHERE m.tenant_id = t.tenant_id AND m.conversation_id = t.conversation_id AND m.id = t.message_id
    );

    SELECT tenant_id, conversation_id, message_id
    FROM copilot_evidences e
    WHERE NOT EXISTS (
      SELECT 1 FROM copilot_messages m
      WHERE m.tenant_id = e.tenant_id AND m.conversation_id = e.conversation_id AND m.id = e.message_id
    );

    SELECT p.tenant_id, p.skill_id, p.skill_version_id
    FROM copilot_pending_skill_invocations p
    JOIN copilot_skill_versions v ON v.tenant_id = p.tenant_id AND v.id = p.skill_version_id
    WHERE v.skill_id <> p.skill_id;

失败策略：约束创建失败时整次 migration 回滚；保留脏数据给人工处理。
回滚：downgrade 删除本版新增约束和 snapshot_event_seq。
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "20261210_0020"
down_revision: str | None = "20261130_0019"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "copilot_messages",
        sa.Column("snapshot_event_seq", sa.Integer(), nullable=False, server_default="0"),
    )
    op.create_unique_constraint(
        "uq_copilot_messages_conversation_id",
        "copilot_messages",
        ["tenant_id", "conversation_id", "id"],
    )
    op.create_unique_constraint(
        "uq_skill_version_skill_id",
        "copilot_skill_versions",
        ["tenant_id", "skill_id", "id"],
    )
    op.create_foreign_key(
        "fk_copilot_tool_runs_message_conversation",
        "copilot_tool_runs",
        "copilot_messages",
        ["tenant_id", "conversation_id", "message_id"],
        ["tenant_id", "conversation_id", "id"],
        ondelete="CASCADE",
    )
    op.create_foreign_key(
        "fk_copilot_evidences_message_conversation",
        "copilot_evidences",
        "copilot_messages",
        ["tenant_id", "conversation_id", "message_id"],
        ["tenant_id", "conversation_id", "id"],
        ondelete="CASCADE",
    )
    op.create_foreign_key(
        "fk_pending_skill_version_skill",
        "copilot_pending_skill_invocations",
        "copilot_skill_versions",
        ["tenant_id", "skill_id", "skill_version_id"],
        ["tenant_id", "skill_id", "id"],
        ondelete="RESTRICT",
    )
    op.create_foreign_key(
        "fk_skill_plan_step_version_skill",
        "copilot_skill_execution_plan_steps",
        "copilot_skill_versions",
        ["tenant_id", "skill_id", "skill_version_id"],
        ["tenant_id", "skill_id", "id"],
        ondelete="RESTRICT",
    )


def downgrade() -> None:
    op.drop_constraint("fk_skill_plan_step_version_skill", "copilot_skill_execution_plan_steps", type_="foreignkey")
    op.drop_constraint("fk_pending_skill_version_skill", "copilot_pending_skill_invocations", type_="foreignkey")
    op.drop_constraint("fk_copilot_evidences_message_conversation", "copilot_evidences", type_="foreignkey")
    op.drop_constraint("fk_copilot_tool_runs_message_conversation", "copilot_tool_runs", type_="foreignkey")
    op.drop_constraint("uq_skill_version_skill_id", "copilot_skill_versions", type_="unique")
    op.drop_constraint("uq_copilot_messages_conversation_id", "copilot_messages", type_="unique")
    op.drop_column("copilot_messages", "snapshot_event_seq")
