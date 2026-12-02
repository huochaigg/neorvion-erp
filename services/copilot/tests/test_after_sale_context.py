"""0011：售后任务的参数来源、隔离和真实工具执行路径回放。"""

import re
from datetime import UTC, date, datetime, timedelta

import httpx
import pytest
from app.ai.types import ChatDelta, ModelToolCall
from app.api.v1.chat import _prepare_with_intent
from app.core.permissions import PermissionCode
from app.erp.client import ErpApiClient
from app.graph.multi_agent import MultiAgentWorkflow
from app.graph.workflow import AgentRuntime, CopilotWorkflow
from app.intent.after_sale import request_after_sale_time, resume_after_sale
from app.intent.context import ContextResolver
from app.skills.applicability import assess_skill, pending_relation
from app.skills.inputs import SkillInputCollector
from app.skills.time_range import parse_business_range
from app.tools.executor import ToolExecutor, ToolRuntime
from app.tools.registry import build_tool_registry

from conftest import make_context


class Session:
    """只替换数据库 I/O，仍运行真实 Pending 判定、SQL 查询构造和工具执行。"""

    def __init__(self, row=None):
        self.row = row
        self.calls = 0

    async def scalar(self, stmt):
        self.calls += 1
        sql = str(stmt.compile(compile_kwargs={"literal_binds": True}))
        if "FROM copilot_intent_contexts" in sql:
            match = re.search(r"copilot_intent_contexts\.conversation_id = (\d+)", sql)
            if match and self.row is not None and self.row.conversation_id != int(match.group(1)):
                return None
            return self.row
        return 1

    def add(self, row):
        self.row = row

    async def commit(self):
        pass


def access():
    context = make_context(extra_permissions={PermissionCode.AFTER_SALE_READ.value})
    return context, AgentRuntime(tools=ToolRuntime(tenant=context, access_token="test-token", erp_audience_authorized=True))


@pytest.mark.parametrize("message,start,end", [
    ("最近30天", "2026-11-01", "2026-11-30"),
    ("最近30days", "2026-11-01", "2026-11-30"),
    ("最近 30 days", "2026-11-01", "2026-11-30"),
    ("last 30 days", "2026-11-01", "2026-11-30"),
    ("近一个月", "2026-10-30", "2026-11-30"),
    ("过去四周", "2026-11-03", "2026-11-30"),
    ("上个月", "2026-10-01", "2026-10-31"),
    ("2026-10-01 至 2026-10-31", "2026-10-01", "2026-10-31"),
])
def test_time_parser_and_skill_pending_share_business_semantics(message, start, end):
    assert parse_business_range(message, date(2026, 11, 30)) == (date.fromisoformat(start), date.fromisoformat(end))
    assert pending_relation(message, missing_fields=["start_date", "end_date"], skill_key="inventory-analysis") == "SUPPLEMENT"


def test_invalid_date_and_new_task_never_become_old_supplement():
    assert parse_business_range("最近400天", date(2026, 11, 30)) is None
    assert parse_business_range("2026-11-31 至 2026-12-01", date(2026, 11, 30)) is None
    assert SkillInputCollector.is_date_supplement("分析最近30天售后情况") is False
    assert pending_relation("分析最近30天售后情况", missing_fields=["start_date"], skill_key="inventory-analysis") == "NEW_TASK"
    assert assess_skill("分析近期售后情况", ["get_after_sale"], allowed_agents=["sales_agent"])[0] is False
    assert assess_skill("分析近期售后情况", ["list_after_sales"], allowed_agents=["sales_agent"])[0] is True


def test_context_keeps_history_for_references_without_promoting_old_slots():
    history = [{"role": "user", "content": "查询订单 SO2026000004"}]
    new = ContextResolver().resolve(
        tenant_id=7, user_id=11, conversation_id=34,
        current_text="分析近期售后情况", recent_messages=history,
    )
    assert not any(item.name == "order_no" for item in new.entities)
    referenced = ContextResolver().resolve(
        tenant_id=7, user_id=11, conversation_id=34,
        current_text="刚才那个订单怎么样", recent_messages=history,
    )
    assert any(item.name == "order_no" for item in referenced.entities)


@pytest.mark.asyncio
async def test_first_turn_creates_scoped_pending_then_time_recovers_original_task(monkeypatch):
    context, runtime = access()
    db = Session()
    prompt = await request_after_sale_time(db, context, 34, 230, "分析近期售后情况", "origin-request", runtime)
    assert prompt and prompt.answer.startswith("请补充分析时间范围")
    assert db.row.status == "COLLECTING"
    assert db.row.conversation_id == 34 and db.row.user_id == context.user_id
    assert db.row.last_resolution["origin_message_id"] == 230
    assert await resume_after_sale(db, context, 99, "最近30days", "next-request", runtime) is None
    assert runtime.effective_task is None  # 不允许跨会话恢复
    db.calls = 0
    monkeypatch.setattr(SkillInputCollector, "business_today", staticmethod(lambda: date(2026, 11, 30)))
    assert await resume_after_sale(db, context, 34, "最近30days", "next-request", runtime) is None
    assert db.row.status == "READY"
    assert db.row.collected_slots == {"start_date": "2026-11-01", "end_date": "2026-11-30"}
    assert "分析近期售后情况" in runtime.effective_task
    assert "2026-11-01T00:00:00+08:00" in runtime.effective_task


@pytest.mark.asyncio
async def test_expired_pending_never_supplies_time_to_new_complete_task():
    context, runtime = access()
    db = Session()
    await request_after_sale_time(db, context, 34, 230, "分析近期售后情况", "old", runtime)
    db.row.expires_at = datetime.now(UTC) - timedelta(seconds=1)
    db.calls = 0
    prompt = await resume_after_sale(db, context, 34, "最近30days", "supplement", runtime)
    assert prompt and prompt.public_data["status"] == "EXPIRED"
    assert db.row.status == "EXPIRED"
    db.calls = 0
    assert await resume_after_sale(db, context, 34, "分析近期售后情况", "fresh", runtime) is None
    fresh = await request_after_sale_time(db, context, 34, 232, "分析近期售后情况", "fresh", runtime)
    assert fresh and db.row.status == "COLLECTING"
    assert db.row.collected_slots == {} and runtime.effective_task is None


@pytest.mark.asyncio
async def test_actual_chat_preflight_replays_time_against_owned_pending(monkeypatch):
    """走 Chat 实际预检入口，确认先建 Pending，下一轮在进入 Skill Selector 前恢复任务。"""
    context, first = access()
    db = Session()
    prompt, _ = await _prepare_with_intent(
        db, context, "分析近期售后情况", "original", first,
        conversation_id=34, message_id=230, skill_mode="AUTO", explicit_skill_key=None,
        selector_adapter=None, recent_messages=[],
    )
    assert prompt and prompt.answer.startswith("请补充分析时间范围")

    async def no_skill(*_args, **_kwargs):
        return None

    monkeypatch.setattr("app.api.v1.chat.prepare_chat_skill", no_skill)
    monkeypatch.setattr(SkillInputCollector, "business_today", staticmethod(lambda: date(2026, 11, 30)))
    _, second = access()
    selected, _ = await _prepare_with_intent(
        db, context, "最近30days", "supplement", second,
        conversation_id=34, message_id=232, skill_mode="AUTO", explicit_skill_key=None,
        selector_adapter=None, recent_messages=[{"role": "user", "content": "分析近期售后情况"}],
    )
    assert selected is None and second.effective_task
    assert db.row.status == "READY"


@pytest.mark.asyncio
async def test_erp_list_tool_uses_tenant_permission_paging_and_evidence():
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["X-Tenant-ID"] == "7"
        assert request.url.path == "/api/v1/after-sales"
        assert request.url.params["created_from"].startswith("2026-11-01")
        assert request.url.params["page_size"] == "1"
        return httpx.Response(200, json={"code": 0, "data": {
            "items": [{"id": 3, "after_sale_no": "AS3", "currency_code": "CNY", "requested_refund_amount": 99, "tenant_id": 7}],
            "total": 2, "page": 1, "page_size": 1,
        }})

    erp = ErpApiClient(base_url="https://erp.test", connect_timeout=1, read_timeout=1, transport=httpx.MockTransport(handler))
    context, _ = access()
    runtime = ToolRuntime(tenant=context, access_token="test-token", erp_audience_authorized=True)
    result = await ToolExecutor(build_tool_registry(), erp).execute(
        ModelToolCall(id="after-sale", name="list_after_sales", arguments='{"created_from":"2026-11-01T00:00:00+08:00","page_size":1}'), runtime,
    )
    assert result.data["has_more"] is True
    assert result.evidences[0]["metadata"]["complete"] is False
    assert result.data["items"][0]["currency_code"] == "CNY"
    assert "tenant_id" not in result.data["items"][0]
    assert "部分页面" in CopilotWorkflow._guard_after_sale_analysis(
        "已经分析完全部售后", list(result.evidences), "分析近期售后情况",
    )
    assert "未取得售后列表" in CopilotWorkflow._guard_after_sale_analysis(
        "好的，我来分析最近30天", [], "分析近期售后情况",
    )
    await erp.aclose()


@pytest.mark.asyncio
async def test_model_finishing_without_erp_data_degrades_business_goal():
    class TextOnlyModel:
        async def stream(self, _messages, *, tools=None, tool_choice=None):
            assert tools and "list_after_sales" in {item["function"]["name"] for item in tools}
            yield ChatDelta(text="好的，我来分析最近30天")
            yield ChatDelta(finished=True)

    context, runtime = access()
    erp = ErpApiClient(base_url="https://erp.test", connect_timeout=1, read_timeout=1,
                       transport=httpx.MockTransport(lambda _: httpx.Response(500)))
    workflow = MultiAgentWorkflow(TextOnlyModel(), ToolExecutor(build_tool_registry(), erp))
    events = [item async for item in workflow.stream([{"role": "user", "content": "分析近期售后情况"}], context=runtime)]
    done = next(item for item in events if item["event"] == "done")
    assert done["data"]["degraded"] is True
    assert "未取得售后列表" in done["data"]["answer"]
    assert runtime.business_goal_unfulfilled is True
    await erp.aclose()
