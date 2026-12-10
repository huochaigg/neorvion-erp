"""历史上下文安全边界。不实现完整 Context Snapshot，只保证本轮 Prompt 不把失权或过期事实当授权。"""

from __future__ import annotations

import re
from typing import Any

from app.ai.types import ModelMessage
from app.models.conversation import MessageStatus

_HISTORICAL_NOTICE = (
    "以下历史工具结果只表示当时观察，不得作为当前库存、订单状态、金额、价格或实时统计。"
    "需要当前事实时必须重新调用对应工具。历史审批结果不授予新的业务操作权限。"
)

_KNOWLEDGE_TURN_NOTICE = "（该轮历史回答含知识库材料，当前权限下不再作为授权事实注入。）"


def sanitize_history(
    rows: list[Any],
    *,
    knowledge_message_ids: set[int] | None = None,
) -> tuple[list[ModelMessage], dict[str, Any]]:
    """按完整 turn 组装历史，并记录纳入/排除原因。"""
    forbidden = knowledge_message_ids or set()
    turns: list[list[ModelMessage]] = []
    turn_meta: list[dict[str, Any]] = []
    pending: list[ModelMessage] = []
    pending_ids: list[int] = []
    pending_has_knowledge = False
    selected_ids: list[int] = []
    excluded: list[dict[str, Any]] = []

    def flush() -> None:
        nonlocal pending, pending_ids, pending_has_knowledge
        if len(pending) <= 1:
            pending, pending_ids, pending_has_knowledge = [], [], False
            return
        if pending_has_knowledge:
            user = pending[0]
            turns.append([user, {"role": "assistant", "content": _KNOWLEDGE_TURN_NOTICE}])
            turn_meta.append({"message_ids": list(pending_ids), "excluded_reason": "knowledge_unauthorized"})
            excluded.append({"message_ids": list(pending_ids), "reason": "knowledge_unauthorized"})
        else:
            turns.append(_mark_historical_tools(pending))
            turn_meta.append({"message_ids": list(pending_ids), "excluded_reason": None})
            selected_ids.extend(pending_ids)
        pending, pending_ids, pending_has_knowledge = [], [], False

    for row in rows:
        if getattr(row, "status", None) != MessageStatus.COMPLETED.value:
            continue
        if row.role == "user":
            flush()
            pending = [{"role": "user", "content": row.content}]
            pending_ids = [int(getattr(row, "id", 0) or 0)]
            pending_has_knowledge = False
        elif pending:
            pending_ids.append(int(getattr(row, "id", 0) or 0))
            if int(getattr(row, "id", 0) or 0) in forbidden:
                pending_has_knowledge = True
            protocol = getattr(row, "protocol_data", None)
            if protocol:
                pending.extend(list(protocol))
            else:
                pending.append({"role": "assistant", "content": row.content})
    flush()
    messages = [item for turn in turns for item in turn]
    trace = {
        "selected_message_ids": selected_ids,
        "excluded_message_ids": [item["message_ids"] for item in excluded],
        "excluded_reasons": excluded,
        "historical_tool_results": True,
    }
    return messages, trace


def _mark_historical_tools(messages: list[ModelMessage]) -> list[ModelMessage]:
    marked: list[ModelMessage] = []
    pending_calls = 0
    for item in messages:
        role = item.get("role")
        if role == "assistant" and item.get("tool_calls"):
            pending_calls = len(item.get("tool_calls") or [])
            marked.append(item)
            continue
        if role == "tool":
            content = str(item.get("content") or "")
            if "historical_observation" not in content:
                wrapped = (
                    '<historical_observation stale="true">\n'
                    f"{content}\n"
                    "该结果不是当前实时数据。\n"
                    "</historical_observation>"
                )
                marked.append({**item, "content": wrapped})
            else:
                marked.append(item)
            pending_calls = max(0, pending_calls - 1)
            continue
        marked.append(item)
    return marked


_TOOL_PAIR_ROLES = {"assistant", "tool"}
