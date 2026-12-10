"""统一执行交接契约。

HTTP 预检确认的任务语义、Skill 固定版本和运行约束，必须变成可序列化数据。
后台用独立 AsyncSession 重建 Runtime，禁止携带 HTTP Request、Session 或 ORM 实例。
allowed_tools 只能收窄当前权限，不能作为新增授权依据。
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.graph.workflow import AgentRuntime
from app.skills.chat import ChatSkillSession
from app.skills.orchestration import MultiSkillChatSession

CONTEXT_SCHEMA_VERSION = "v16"


class PreparedExecutionContext(BaseModel):
    """HTTP 预检与后台执行之间的唯一交接对象。"""

    model_config = ConfigDict(extra="forbid")

    schema_version: Literal["v16"] = Field(default=CONTEXT_SCHEMA_VERSION, description="交接契约版本")

    request_id: str = Field(description="服务端稳定请求 ID")
    client_request_id: str = Field(default="", description="客户端幂等 ID，可空")
    tenant_id: int
    user_id: int
    conversation_id: int
    assistant_message_id: int = Field(description="本轮助手消息 ID")
    user_message_id: int | None = Field(default=None, description="对应的用户消息 ID，重试时可能为空")

    original_message: str = Field(description="用户原始输入，不是模型改写结果")
    effective_task: str | None = Field(
        default=None,
        description="程序确认后的本轮任务文本，例如售后补参后的完整查询",
    )
    confirmed_inputs: dict[str, Any] = Field(
        default_factory=dict,
        description="程序确认的业务参数，例如 start_date/end_date；不是模型猜测",
    )
    source_message_ids: list[int] = Field(default_factory=list, description="补参来源消息 ID")
    intent_resolution: dict[str, Any] | None = Field(
        default=None,
        description="IntentResolution 序列化结果；后台只作为路由约束，需重新鉴权",
    )
    skill_mode: str = Field(default="AUTO", description="AUTO / MANUAL / NONE")
    explicit_skill_key: str | None = Field(default=None, description="用户显式指定的 Skill")

    skill_kind: Literal["none", "single", "multi"] = Field(
        default="none",
        description="none 表示普通 Chat；single/multi 需按 ID 重载",
    )
    skill_id: int | None = None
    skill_version_id: int | None = Field(default=None, description="固定 SkillVersion 主键，不是版本号")
    skill_run_id: int | None = None
    execution_plan_id: int | None = None
    plan_step_ids: list[int] = Field(default_factory=list)
    validated_input: dict[str, Any] | None = Field(
        default=None,
        description="已通过 Schema 校验的 Skill 输入",
    )
    skill_agent_groups: list[list[tuple[str, str]]] | None = Field(
        default=None,
        description="多 Skill 的 Agent 分组，元素为 (agent_name, step_key)",
    )
    selection_snapshot: dict[str, Any] = Field(default_factory=dict, description="Skill 选择诊断快照")

    allowed_agents: list[str] | None = Field(
        default=None,
        description="预检收窄后的 Agent 列表，只能再求交，不能扩大",
    )
    allowed_tools: list[str] | None = Field(
        default=None,
        description="预检收窄后的工具白名单；后台必须与当前 IAM/治理求交",
    )
    max_model_calls: int | None = None
    max_tool_calls: int | None = None
    allow_multi_agent: bool | None = None
    agent_name: str | None = None
    agent_task_id: str | None = None
    forbid_write_tools: bool | None = None
    blocked_tools: list[str] = Field(default_factory=list)
    preflight_events: list[dict[str, Any]] = Field(
        default_factory=list,
        description="已执行的预检 Tool/Evidence 事件，后台只回放记录，不重跑副作用",
    )

    history_cutoff_message_id: int | None = Field(
        default=None,
        description="历史窗口右开截止；重试时为原助手消息 ID",
    )
    execution_generation: int = Field(default=1, description="fencing token，迟到 Worker 不得覆盖更新代")
    prepared_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    skip_intent: bool = Field(default=True, description="HTTP 已完成预检时后台不得重跑 Intent")

    def diagnostic_log(self) -> dict[str, Any]:
        """脱敏诊断字段，禁止写入 Token 或完整工具返回。"""
        return {
            "schema_version": self.schema_version,
            "request_id": self.request_id,
            "tenant_id": self.tenant_id,
            "conversation_id": self.conversation_id,
            "assistant_message_id": self.assistant_message_id,
            "skill_kind": self.skill_kind,
            "skill_id": self.skill_id,
            "skill_version_id": self.skill_version_id,
            "skill_run_id": self.skill_run_id,
            "execution_plan_id": self.execution_plan_id,
            "has_effective_task": bool(self.effective_task),
            "confirmed_input_keys": sorted(self.confirmed_inputs),
            "allowed_tools_count": len(self.allowed_tools or []),
            "max_model_calls": self.max_model_calls,
            "max_tool_calls": self.max_tool_calls,
            "execution_generation": self.execution_generation,
            "history_cutoff_message_id": self.history_cutoff_message_id,
            "skip_intent": self.skip_intent,
        }


def capture_prepared_context(
    *,
    turn: Any,
    auth: Any,
    runtime: AgentRuntime,
    skill_session: ChatSkillSession | MultiSkillChatSession | None,
    intent_resolution: Any | None,
    original_message: str,
    skip_intent: bool = True,
    history_cutoff_message_id: int | None = None,
    execution_generation: int = 1,
) -> PreparedExecutionContext:
    """从 HTTP 预检 Runtime 抽出可序列化契约，丢弃 Session 与 ORM。"""
    tools = runtime.tools
    skill_kind: Literal["none", "single", "multi"] = "none"
    skill_id = None
    skill_version_id = None
    skill_run_id = None
    execution_plan_id = None
    plan_step_ids: list[int] = []
    validated_input = None
    skill_agent_groups = runtime.skill_agent_groups
    selection_snapshot: dict[str, Any] = {}
    if isinstance(skill_session, ChatSkillSession):
        skill_kind = "single"
        skill_id = skill_session.loaded.skill.id
        skill_version_id = skill_session.loaded.version.id
        skill_run_id = skill_session.row.id
        validated_input = dict(skill_session.validated_input)
        selection_snapshot = dict(skill_session.row.selection_snapshot or {})
    elif isinstance(skill_session, MultiSkillChatSession):
        skill_kind = "multi"
        execution_plan_id = skill_session.plan.id
        plan_step_ids = [item.step.id for item in skill_session.items if item.step.id]
        skill_agent_groups = skill_session.agent_groups
        selection_snapshot = dict(skill_session.plan.selection_snapshot or {})
        if skill_session.items:
            first = skill_session.items[0]
            skill_id = first.loaded.skill.id
            skill_version_id = first.loaded.version.id
            skill_run_id = first.run.id
    intent_payload = None
    if intent_resolution is not None and hasattr(intent_resolution, "model_dump"):
        intent_payload = intent_resolution.model_dump(mode="json")
    confirmed = {}
    if runtime.effective_task:
        confirmed["effective_task"] = True
    return PreparedExecutionContext(
        request_id=str(auth.request_id),
        client_request_id=str(getattr(turn, "client_request_id", "") or ""),
        tenant_id=int(auth.context.tenant_id),
        user_id=int(auth.context.user_id),
        conversation_id=int(turn.conversation_id),
        assistant_message_id=int(turn.message_id),
        original_message=original_message,
        effective_task=runtime.effective_task,
        confirmed_inputs=confirmed,
        intent_resolution=intent_payload,
        skill_mode=str(auth.skill_mode or "AUTO"),
        explicit_skill_key=auth.skill_key,
        skill_kind=skill_kind,
        skill_id=skill_id,
        skill_version_id=skill_version_id,
        skill_run_id=skill_run_id,
        execution_plan_id=execution_plan_id,
        plan_step_ids=plan_step_ids,
        validated_input=validated_input,
        skill_agent_groups=skill_agent_groups,
        selection_snapshot=selection_snapshot,
        allowed_agents=[runtime.agent_name] if runtime.agent_name else None,
        allowed_tools=sorted(tools.allowed_tools) if tools is not None and tools.allowed_tools is not None else None,
        max_model_calls=runtime.max_model_calls,
        max_tool_calls=tools.max_calls_override if tools is not None else None,
        allow_multi_agent=runtime.allow_multi_agent,
        agent_name=runtime.agent_name,
        agent_task_id=runtime.agent_task_id,
        forbid_write_tools=tools.forbid_write_tools if tools is not None else None,
        blocked_tools=sorted(tools.blocked_tools or ()) if tools is not None else [],
        preflight_events=list(runtime.preflight_events),
        history_cutoff_message_id=history_cutoff_message_id,
        execution_generation=execution_generation,
        skip_intent=skip_intent,
    )


def apply_constraint_intersection(runtime: AgentRuntime, prepared: PreparedExecutionContext) -> None:
    """把预检约束作为收窄条件应用到当前 Runtime，不得扩大治理白名单。"""
    runtime.effective_task = prepared.effective_task
    runtime.preflight_events = list(prepared.preflight_events)
    runtime.agent_name = prepared.agent_name
    runtime.agent_task_id = prepared.agent_task_id
    if prepared.allow_multi_agent is not None:
        runtime.allow_multi_agent = prepared.allow_multi_agent
    if prepared.max_model_calls is not None:
        current = runtime.max_model_calls
        runtime.max_model_calls = (
            prepared.max_model_calls if current is None else min(current, prepared.max_model_calls)
        )
    if prepared.skill_agent_groups is not None:
        runtime.skill_agent_groups = prepared.skill_agent_groups
    tools = runtime.tools
    if tools is None:
        return
    if prepared.forbid_write_tools:
        tools.forbid_write_tools = True
    if prepared.blocked_tools:
        tools.blocked_tools = frozenset(tools.blocked_tools or ()) | frozenset(prepared.blocked_tools)
    if prepared.allowed_tools is not None:
        snapshot = frozenset(prepared.allowed_tools)
        if tools.allowed_tools is None:
            tools.allowed_tools = snapshot
        else:
            tools.allowed_tools = tools.allowed_tools & snapshot
    if prepared.max_tool_calls is not None:
        current_limit = tools.max_calls_override
        tools.max_calls_override = (
            prepared.max_tool_calls if current_limit is None else min(current_limit, prepared.max_tool_calls)
        )
        tools.global_call_limit = tools.max_calls_override
