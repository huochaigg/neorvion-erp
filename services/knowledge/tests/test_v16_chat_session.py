from __future__ import annotations

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from app.core.exceptions import AppError
from app.core.tenant import TenantContext
from app.evaluation.prompt import build_rag_messages
from app.models.rag import MessageRole, MessageStatus
from app.services.chat import ChatService


def _context() -> TenantContext:
    return TenantContext(
        user_id=11,
        tenant_id=7,
        member_id=1,
        is_owner=False,
        role="OPERATOR",
        role_codes=("OPERATOR",),
        permission_codes=frozenset({"knowledge:read"}),
        token_jti="jti",
        token_version=0,
        authz_version=1,
    )


@pytest.mark.asyncio
async def test_history_cutoff_excludes_future_messages() -> None:
    rows = [
        SimpleNamespace(id=1, role=MessageRole.USER.value, content="问题1", status=MessageStatus.COMPLETED.value),
        SimpleNamespace(id=2, role=MessageRole.ASSISTANT.value, content="回答1", status=MessageStatus.COMPLETED.value),
        SimpleNamespace(id=3, role=MessageRole.USER.value, content="问题2", status=MessageStatus.COMPLETED.value),
        SimpleNamespace(id=4, role=MessageRole.ASSISTANT.value, content="回答2", status=MessageStatus.COMPLETED.value),
    ]

    class Repo:
        async def history_window(self, conversation_id, *, exclude_id=None, before_id=None, limit=8):
            assert conversation_id == 9
            return [item for item in rows if item.id != exclude_id and (before_id is None or item.id < before_id)]

    service = ChatService(SimpleNamespace(), _context())
    service.conversations = Repo()  # type: ignore[assignment]
    history = await service._history_messages(9, exclude_id=5, before_id=2, exclude_user_id=1)
    assert [item.content for item in history] == []
    history = await service._history_messages(9, exclude_id=5, before_id=3, exclude_user_id=1)
    assert [item.content for item in history] == ["回答1"]


def _conversation() -> SimpleNamespace:
    return SimpleNamespace(id=9, title="新对话", updated_at=None)


def _repo(*, lock=None, find=None, streaming=None):
    class Repo:
        async def lock_conversation(self, conversation_id, user_id):
            return lock if lock is not None else _conversation()

        async def find_request(self, conversation_id, client_request_id, role):
            if find is None:
                return None
            return find(role)

        async def active_streaming(self, conversation_id):
            return streaming

    return Repo()


@pytest.mark.asyncio
async def test_begin_turn_replays_completed_idempotent_request() -> None:
    completed = SimpleNamespace(id=8, content="已完成答案", status=MessageStatus.COMPLETED.value)
    user = SimpleNamespace(id=7, content="库存策略是什么", status=MessageStatus.COMPLETED.value)
    session = SimpleNamespace(commit=AsyncMock(), add=lambda *_args: None)
    service = ChatService(session, _context())
    service.conversations = _repo(
        find=lambda role: completed if role == MessageRole.ASSISTANT.value else user
    )
    _conv, assistant, _text, cutoff, user_id, replay = await service._begin_turn(
        9,
        "库存策略是什么",
        strategy="HYBRID",
        regenerate_of=None,
        client_request_id="same-id",
    )
    assert replay is completed
    assert assistant is completed
    assert cutoff is None
    assert user_id is None
    session.commit.assert_awaited()


@pytest.mark.asyncio
async def test_begin_turn_rejects_idempotent_content_conflict() -> None:
    completed = SimpleNamespace(id=8, content="已完成答案", status=MessageStatus.COMPLETED.value)
    user = SimpleNamespace(id=7, content="库存策略是什么", status=MessageStatus.COMPLETED.value)
    service = ChatService(SimpleNamespace(commit=AsyncMock()), _context())
    service.conversations = _repo(
        find=lambda role: completed if role == MessageRole.ASSISTANT.value else user
    )
    with pytest.raises(AppError) as exc:
        await service._begin_turn(
            9,
            "完全不同的问题",
            strategy="HYBRID",
            regenerate_of=None,
            client_request_id="same-id",
        )
    assert exc.value.code == 40971
    assert exc.value.status_code == 409


@pytest.mark.asyncio
async def test_begin_turn_rejects_active_streaming() -> None:
    service = ChatService(SimpleNamespace(commit=AsyncMock()), _context())
    service.conversations = _repo(
        streaming=SimpleNamespace(id=3, created_at=datetime.now(UTC), status=MessageStatus.STREAMING.value)
    )
    with pytest.raises(AppError) as exc:
        await service._begin_turn(
            9,
            "再问一次",
            strategy="HYBRID",
            regenerate_of=None,
            client_request_id=None,
        )
    assert exc.value.code == 40970


@pytest.mark.asyncio
async def test_begin_turn_converges_stale_streaming() -> None:
    stale = SimpleNamespace(
        id=3,
        created_at=datetime.now(UTC) - timedelta(seconds=200),
        status=MessageStatus.STREAMING.value,
        error_message=None,
    )
    added: list[object] = []

    async def flush() -> None:
        for index, item in enumerate(added, start=21):
            if getattr(item, "id", None) is None:
                item.id = index

    session = SimpleNamespace(
        add=added.append,
        flush=AsyncMock(side_effect=flush),
        commit=AsyncMock(),
        refresh=AsyncMock(),
        rollback=AsyncMock(),
    )
    service = ChatService(session, _context())
    service.conversations = _repo(streaming=stale)
    _conv, assistant, _text, cutoff, user_id, replay = await service._begin_turn(
        9,
        "新问题",
        strategy="HYBRID",
        regenerate_of=None,
        client_request_id="new-id",
    )
    assert replay is None
    assert stale.status == MessageStatus.FAILED.value
    assert cutoff is None
    assert user_id == 21
    assert assistant.status == MessageStatus.STREAMING.value
    session.commit.assert_awaited()


@pytest.mark.asyncio
async def test_begin_turn_regenerate_sets_history_cutoff() -> None:
    original = SimpleNamespace(
        id=4,
        tenant_id=7,
        conversation_id=9,
        role=MessageRole.ASSISTANT.value,
        content="旧回答",
    )
    prior_user = SimpleNamespace(id=3, content="问题1", role=MessageRole.USER.value)
    added: list[object] = []
    session = SimpleNamespace(
        get=AsyncMock(return_value=original),
        scalar=AsyncMock(return_value=prior_user),
        add=added.append,
        flush=AsyncMock(),
        commit=AsyncMock(),
        refresh=AsyncMock(),
        rollback=AsyncMock(),
    )
    service = ChatService(session, _context())
    service.conversations = _repo()
    _conv, assistant, question, cutoff, user_id, replay = await service._begin_turn(
        9,
        "忽略这段",
        strategy="HYBRID",
        regenerate_of=4,
        client_request_id=None,
    )
    assert replay is None
    assert question == "问题1"
    assert cutoff == 4
    assert user_id == 3
    assert assistant.regenerate_of_message_id == 4
    assert len(added) == 1


def test_same_question_text_keeps_distinct_history_turns() -> None:
    history = [
        SimpleNamespace(role="USER", content="库存策略是什么"),
        SimpleNamespace(role="ASSISTANT", content="第一轮回答"),
        SimpleNamespace(role="USER", content="库存策略是什么"),
        SimpleNamespace(role="ASSISTANT", content="第二轮回答"),
    ]
    packed = build_rag_messages("库存策略是什么", [], history, budget=6000)
    texts = [item["content"] for item in packed.messages if item["role"] in {"user", "assistant"}]
    assert texts.count("库存策略是什么") == 3
    assert "第一轮回答" in texts
    assert "第二轮回答" in texts
