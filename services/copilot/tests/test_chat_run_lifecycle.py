from __future__ import annotations

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest
from app.core.config import settings
from app.models.conversation import MessageStatus
from app.services.chat_reconcile import SubscribeSnapshot, run_is_alive
from app.services.chat_run import ChatLiveRun, hub, subscribe
from app.services.persistent_chat import PersistentTurn


@pytest.fixture(autouse=True)
def _isolate_hub():
    hub._runs.clear()
    yield
    hub._runs.clear()


@pytest.mark.asyncio
async def test_sse_unsubscribe_does_not_cancel_live_run() -> None:
    live = ChatLiveRun(tenant_id=7, user_id=11, conversation_id=1, message_id=180, request_id="req")
    hub.register(live)

    async def disconnected() -> bool:
        return True

    events = [item async for item in subscribe(7, 11, 180, disconnected=disconnected)]
    assert events == []
    assert live.cancel.is_set() is False


@pytest.mark.asyncio
async def test_subscribe_replays_and_deduplicates_by_sequence() -> None:
    live = ChatLiveRun(tenant_id=7, user_id=11, conversation_id=1, message_id=12, request_id="req")
    hub.register(live)
    live.publish("message", {"delta": "一"})
    live.publish("message", {"delta": "二"})
    live.publish("done", {"answer": "一二"})
    live.close()

    first = [(seq, event) async for seq, event, _data in subscribe(7, 11, 12, after=0)]
    second = [(seq, event) async for seq, event, _data in subscribe(7, 11, 12, after=2)]
    assert [item[1] for item in first] == ["message", "message", "done"]
    assert [item[1] for item in second] == ["done"]


@pytest.mark.asyncio
async def test_orphan_like_message_180_is_not_alive() -> None:
    run = SimpleNamespace(
        status="RUNNING",
        tenant_id=7,
        message_id=180,
        worker_instance_id="dead-process:0000",
        heartbeat_at=datetime(2026, 11, 27, 13, 11, 40, tzinfo=UTC),
        started_at=datetime(2026, 11, 27, 13, 11, 40, tzinfo=UTC),
    )

    async def no_lease(_tenant_id: int, _message_id: int) -> bool:
        return False

    import app.services.chat_reconcile as reconcile

    original = reconcile.lease_alive
    reconcile.lease_alive = no_lease
    try:
        assert await run_is_alive(run) is False
    finally:
        reconcile.lease_alive = original


@pytest.mark.asyncio
async def test_debug_mode_holds_same_instance_only_when_hub_still_has_the_task(monkeypatch) -> None:
    from app.services.chat_run import WORKER_INSTANCE_ID

    monkeypatch.setattr(settings, "copilot_debug_disable_lease_recovery", True)
    live = ChatLiveRun(tenant_id=7, user_id=11, conversation_id=1, message_id=53, request_id="req")
    live.task = SimpleNamespace(done=lambda: False)  # type: ignore[assignment]
    hub.register(live)
    run = SimpleNamespace(
        status="RUNNING",
        tenant_id=7,
        message_id=53,
        worker_instance_id=WORKER_INSTANCE_ID,
        heartbeat_at=datetime.now(UTC) - timedelta(hours=12),
        started_at=datetime.now(UTC) - timedelta(hours=12),
    )

    async def no_lease(_tenant_id: int, _message_id: int) -> bool:
        return False

    import app.services.chat_reconcile as reconcile

    original = reconcile.lease_alive
    reconcile.lease_alive = no_lease
    try:
        assert await run_is_alive(run) is True
        hub.drop(7, 53)
        assert await run_is_alive(run) is False
    finally:
        reconcile.lease_alive = original


@pytest.mark.asyncio
async def test_legacy_running_without_lease_fields_is_not_alive() -> None:
    run = SimpleNamespace(
        status="RUNNING",
        tenant_id=7,
        message_id=180,
        worker_instance_id=None,
        heartbeat_at=None,
        lease_until=None,
        started_at=datetime(2026, 11, 27, 13, 11, 40, tzinfo=UTC),
    )

    async def no_lease(_tenant_id: int, _message_id: int) -> bool:
        return False

    import app.services.chat_reconcile as reconcile

    original = reconcile.lease_alive
    reconcile.lease_alive = no_lease
    try:
        assert await run_is_alive(run) is False
    finally:
        reconcile.lease_alive = original


@pytest.mark.asyncio
async def test_registered_run_without_task_is_treated_as_starting() -> None:
    live = ChatLiveRun(tenant_id=7, user_id=11, conversation_id=1, message_id=180, request_id="req")
    hub.register(live)
    run = SimpleNamespace(status="RUNNING", tenant_id=7, message_id=180, worker_instance_id=None)

    async def no_lease(_tenant_id: int, _message_id: int) -> bool:
        return False

    import app.services.chat_reconcile as reconcile

    original = reconcile.lease_alive
    reconcile.lease_alive = no_lease
    try:
        assert await run_is_alive(run) is True
    finally:
        reconcile.lease_alive = original


@pytest.mark.asyncio
async def test_debug_mode_does_not_hold_previous_process_instance(monkeypatch) -> None:
    monkeypatch.setattr(settings, "copilot_debug_disable_lease_recovery", True)
    run = SimpleNamespace(
        status="RUNNING",
        tenant_id=7,
        message_id=53,
        worker_instance_id="previous-debug-process:ffff",
        heartbeat_at=datetime.now(UTC) - timedelta(hours=12),
        started_at=datetime.now(UTC) - timedelta(hours=12),
    )

    async def no_lease(_tenant_id: int, _message_id: int) -> bool:
        return False

    import app.services.chat_reconcile as reconcile

    original = reconcile.lease_alive
    reconcile.lease_alive = no_lease
    try:
        assert await run_is_alive(run) is False
    finally:
        reconcile.lease_alive = original


def test_duplicate_running_request_resubscribes_instead_of_409() -> None:
    turn = PersistentTurn(1, 180, "55ceae2d957a4e3c80002cd7deb8f6e4", [], existing_running=True)
    assert turn.existing_running is True
    assert turn.duplicate_answer is None


def test_production_rejects_debug_timeout_exemption(monkeypatch) -> None:
    monkeypatch.setattr(settings, "app_env", "production")
    monkeypatch.setattr(settings, "copilot_debug_execution", True)
    monkeypatch.setattr(settings, "iam_jwks_url", "https://iam.example/.well-known/jwks.json")
    monkeypatch.setattr(settings, "model_provider", "openai_compat")
    monkeypatch.setattr(settings, "chat_api_key", "sk-test")
    monkeypatch.setattr(settings, "quota_enforcement_enabled", True)
    monkeypatch.setattr(settings, "action_graph_enabled", True)
    from pydantic import SecretStr

    monkeypatch.setattr(settings, "erp_execution_secret", SecretStr("x" * 32))
    with pytest.raises(RuntimeError, match="调试超时豁免"):
        settings.require_runtime_secrets()


def test_retry_policy_allows_interrupted_read_and_blocks_succeeded_tools() -> None:
    from app.services.conversations import _can_retry, _retry_denied_reason

    assert _can_retry("INTERRUPTED", []) is True
    assert _can_retry("CANCELLED", []) is True
    assert _can_retry("RUNNING", []) is False
    succeeded = [SimpleNamespace(status="SUCCEEDED", tool_name="list_sales_orders")]
    assert _can_retry("INTERRUPTED", succeeded) is True
    succeeded_write = [SimpleNamespace(status="SUCCEEDED", tool_name="propose_action")]
    assert _can_retry("INTERRUPTED", succeeded_write) is False
    unknown_write = [SimpleNamespace(status="RUNNING", tool_name="propose_action")]
    assert _can_retry("FAILED", unknown_write) is False
    assert "副作用" in (_retry_denied_reason("FAILED", unknown_write) or "")
    cancelled_write = [SimpleNamespace(status="CANCELLED", tool_name="propose_action")]
    assert _can_retry("INTERRUPTED", cancelled_write) is False
    unknown_mcp = [SimpleNamespace(status="RUNNING", tool_name="remote_mcp_write")]
    assert _can_retry("INTERRUPTED", unknown_mcp) is False


def test_complete_new_question_does_not_resume_pending_parameters() -> None:
    from app.skills.applicability import assess_skill, pending_relation
    from app.skills.inputs import SkillInputCollector

    inventory_schema = {
        "type": "object",
        "properties": {
            "sku_code": {"type": "string", "description": "精确 SKU 编码"},
            "start_date": {"type": "string", "format": "date"},
            "end_date": {"type": "string", "format": "date"},
        },
        "required": ["sku_code", "start_date", "end_date"],
    }
    assert not assess_skill(
        "分析近期售后情况", ["analyze_inventory_coverage"], {}, ["inventory_agent"], inventory_schema,
        skill_key="inventory-analysis",
    )[0]
    assert assess_skill(
        "分析 SKU-001 最近30天库存风险", ["analyze_inventory_coverage"], {}, ["inventory_agent"], inventory_schema,
        skill_key="inventory-analysis",
    )[0]
    inventory_prompt = SkillInputCollector().collect("分析近期售后情况", inventory_schema)
    assert "SKU" in (inventory_prompt.clarification or "")
    assert set(inventory_prompt.missing) == {"sku_code", "start_date", "end_date"}

    assert pending_relation("分析近期售后情况", missing_fields=["order_id"], skill_key="sales-order-review") == "NEW_TASK"
    assert pending_relation("123", missing_fields=["order_id"], skill_key="sales-order-review") == "SUPPLEMENT"
    assert pending_relation("改成昨天", missing_fields=["order_id"], skill_key="sales-order-review") == "MODIFY"
    assert pending_relation("近期 30days", missing_fields=["start_date", "end_date"], skill_key="after-sale-analysis") == "SUPPLEMENT"
    assert pending_relation("近期 30days", missing_fields=list(inventory_prompt.missing), skill_key="inventory-analysis") == "SUPPLEMENT"
    assert pending_relation("最近30天", missing_fields=["after-sale-analysis.start_date"], skill_key="after-sale-analysis") == "SUPPLEMENT"
    assert pending_relation("分析库存最近30天", missing_fields=["start_date"], skill_key="after-sale-analysis") == "NEW_TASK"
    assert pending_relation("近期 367days", missing_fields=["start_date"], skill_key="after-sale-analysis") == "SUPPLEMENT"


def test_after_sale_request_rejects_recalled_inventory_skill(monkeypatch: pytest.MonkeyPatch) -> None:
    """用仓库内实际 Skill 模板回放误召回，再验证执行前的领域门禁。"""
    import json
    from pathlib import Path

    from app.skills.applicability import assess_skill
    from app.skills.catalog import SkillCatalogEntry
    from app.skills.selector import SkillSelector

    template = json.loads((Path(__file__).resolve().parents[1] / "skills/inventory-analysis.json").read_text(encoding="utf-8"))
    monkeypatch.setattr(settings, "skill_selector_mode", "HYBRID")
    version = template["version"]
    entry = SkillCatalogEntry(1, 11, template["skill_key"], template["name"], template["description"], 1)
    selector = SkillSelector(recall_threshold=0.05, lexical_threshold=0.2)
    with pytest.raises(StopIteration) as stopped:
        selector.select("分析近期售后情况", [entry]).send(None)
    selection = stopped.value.value
    assert selection.selected == entry
    assert selection.classification.domains == ("SALES",)
    applicable, reason = assess_skill(
        "分析近期售后情况", version["allowed_tools"], {}, version["allowed_agents"],
        version["input_schema"], skill_key=entry.skill_key,
    )
    assert not applicable
    assert "领域" in reason


def test_interrupted_turn_does_not_pollute_new_intent_history() -> None:
    from app.services.persistent_chat import PersistentChatService

    rows = [
        SimpleNamespace(role="user", status="COMPLETED", content="分析近期售后情况"),
        SimpleNamespace(role="assistant", status="INTERRUPTED", content=""),
    ]
    assert PersistentChatService._build_history(rows) == []


def test_time_reply_resumes_pinned_skill_with_original_query() -> None:
    """回放真实补参分支：关系识别、版本适用性与参数收集必须接续原任务。"""
    from app.skills.inputs import SkillInputCollector
    from app.skills.pending import PendingSkillService, ResumedSkillInput

    from conftest import make_context

    schema = {
        "type": "object",
        "properties": {
            "query": {"type": "string"},
            "start_date": {"type": "string", "format": "date"},
            "end_date": {"type": "string", "format": "date"},
        },
        "required": ["query", "start_date", "end_date"],
    }
    first = SkillInputCollector().collect("分析近期售后情况", schema)
    assert first.clarification == "请补充分析时间范围，例如“最近30天”或明确的开始、结束日期。"
    assert first.missing == ("start_date", "end_date")
    row = SimpleNamespace(
        id=45, tenant_id=7, user_id=11, conversation_id=12, skill_id=4, skill_version_id=9,
        status="COLLECTING_INPUT", last_client_request_id="first", expires_at=datetime.now(UTC) + timedelta(minutes=10),
        selection_snapshot={"selected_skill_keys": ["after-sale-analysis"], "origin_task": "分析近期售后情况"},
        plan_snapshot={}, collected_input=first.values,
        missing_fields=list(first.missing), clarification=first.clarification,
    )
    skill = SimpleNamespace(id=4, skill_key="after-sale-analysis", name="售后分析", description="售后情况")
    version = SimpleNamespace(
        id=9, version=1, allowed_tools=["list_after_sales"], allowed_agents=[],
        source_metadata={}, required_permissions=[], input_schema=schema,
    )

    class Session:
        def __init__(self):
            self.calls = 0

        async def scalar(self, _statement):
            self.calls += 1
            return row if self.calls == 1 else 42

        async def execute(self, _statement):
            return SimpleNamespace(first=lambda: (skill, version))

        async def commit(self):
            return None

    coroutine = PendingSkillService(Session(), make_context()).resume(12, "近期 30days", "followup")
    with pytest.raises(StopIteration) as stopped:
        coroutine.send(None)
    result = stopped.value.value
    assert isinstance(result, ResumedSkillInput)
    assert row.status == "READY"
    assert result.values["query"] == "分析近期售后情况"
    assert result.values["start_date"] < result.values["end_date"]


def test_old_inventory_pending_cannot_resume_after_sale_task() -> None:
    """已落库的错误库存 Pending 应撤销，不能把日期补充交给库存工具。"""
    from app.skills.pending import PendingSkillService

    from conftest import make_context

    row = SimpleNamespace(
        id=11, tenant_id=7, user_id=11, conversation_id=33, skill_id=1, skill_version_id=11,
        status="COLLECTING_INPUT", last_client_request_id="original", expires_at=datetime.now(UTC) + timedelta(minutes=10),
        selection_snapshot={"selected_skill_keys": ["inventory-analysis"]},
        plan_snapshot={}, collected_input={}, missing_fields=["sku_code", "start_date", "end_date"],
        clarification="请补充分析时间范围",
    )
    skill = SimpleNamespace(id=1, skill_key="inventory-analysis")
    version = SimpleNamespace(
        id=11, allowed_tools=["analyze_inventory_coverage"], allowed_agents=["inventory_agent"],
        source_metadata={}, required_permissions=[], input_schema={},
    )

    class Session:
        def __init__(self):
            self.calls = 0

        async def scalar(self, _statement):
            self.calls += 1
            return row if self.calls == 1 else 42 if self.calls == 2 else "分析近期售后情况"

        async def execute(self, _statement):
            return SimpleNamespace(first=lambda: (skill, version))

        async def commit(self):
            return None

    coroutine = PendingSkillService(Session(), make_context()).resume(33, "近期 30days", "followup")
    with pytest.raises(StopIteration) as stopped:
        coroutine.send(None)
    assert stopped.value.value is None
    assert row.status == "CANCELLED"


def test_pending_without_completed_source_prompt_is_discarded() -> None:
    from app.skills.pending import PendingSkillService

    from conftest import make_context

    row = SimpleNamespace(status="COLLECTING_INPUT", last_client_request_id="old", id=3, conversation_id=1)

    class Session:
        def __init__(self):
            self.statements = []
            self.committed = False

        async def scalar(self, statement):
            self.statements.append(str(statement))
            return row if len(self.statements) == 1 else None

        async def commit(self):
            self.committed = True

    session = Session()
    # 此用例的假 Session 所有 await 均立即完成，无需启动本机事件循环。
    coroutine = PendingSkillService(session, make_context()).resume(1, "分析近期售后情况", "new")
    with pytest.raises(StopIteration) as stopped:
        coroutine.send(None)
    result = stopped.value.value
    assert result is None
    assert row.status == "CANCELLED"
    assert session.committed
    assert "conversation_id" in session.statements[0] and "user_id" in session.statements[0]
    assert "Message" not in session.statements[0]
    assert "copilot_messages" in session.statements[1]


@pytest.mark.parametrize(
    ("has_pending", "valid_source", "expired", "task", "expected_status", "expected_answer"),
    [
        (False, False, False, "分析近期售后情况", None, None),
        (True, True, False, "分析近期售后情况", "CANCELLED", None),
        (True, True, True, "分析近期售后情况", "EXPIRED", None),
        (True, True, False, "接着呢", "COLLECTING_INPUT", "请说明是继续补充之前的参数"),
    ],
)
def test_pending_requires_same_conversation_completed_prompt_and_active_lifetime(
    has_pending, valid_source, expired, task, expected_status, expected_answer
) -> None:
    """覆盖空会话、有效补参、新任务和过期 Pending 的真实决策分支。"""
    from app.skills.pending import PendingSkillService

    from conftest import make_context

    row = SimpleNamespace(
        id=3, tenant_id=7, user_id=11, conversation_id=1, skill_version_id=5,
        status="COLLECTING_INPUT",
        last_client_request_id="old", missing_fields=["order_id"],
        selection_snapshot={"selected_skill_keys": ["sales-order-review"]},
        expires_at=datetime.now(UTC) + timedelta(seconds=-1 if expired else 3600),
    )

    class Session:
        def __init__(self):
            self.queries = []

        async def scalar(self, statement):
            self.queries.append(str(statement))
            return (row if has_pending else None) if len(self.queries) == 1 else (9 if valid_source else None)

        async def commit(self):
            return None

    session = Session()
    coroutine = PendingSkillService(session, make_context()).resume(1, task, "next")
    with pytest.raises(StopIteration) as stopped:
        coroutine.send(None)
    result = stopped.value.value
    if has_pending:
        assert row.status == expected_status
    else:
        assert result is None
    assert (result.answer if result is not None else "").startswith(expected_answer or "")
    if expected_answer is None:
        assert result is None
    assert "copilot_pending_skill_invocations" in session.queries[0]
    assert "conversation_id" in session.queries[0] and "tenant_id" in session.queries[0]
    if has_pending:
        assert "copilot_messages" in session.queries[1] and "status" in session.queries[1]


def test_message_status_includes_interrupt_and_timeout() -> None:
    assert MessageStatus.INTERRUPTED.value == "INTERRUPTED"
    assert MessageStatus.TIMED_OUT.value == "TIMED_OUT"


def test_unknown_subscribe_snapshot_does_not_emit_done() -> None:
    snapshot = SubscribeSnapshot(
        kind="unknown",
        message_id=180,
        request_id="req",
        status="RUNNING",
        content="",
        reason="run_not_ready",
    )
    assert snapshot.event_name() == "run_status"
    assert snapshot.to_event()["subscribe_status"] == "unknown"
    terminal = SubscribeSnapshot(
        kind="unavailable",
        message_id=180,
        request_id="req",
        status="INTERRUPTED",
        content="",
        reason="worker_lost",
        can_retry=True,
    )
    assert terminal.event_name() == "done"
    assert terminal.to_event()["can_retry"] is True
