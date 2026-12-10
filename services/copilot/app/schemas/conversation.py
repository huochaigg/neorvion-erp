from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, model_validator


class ConversationCreate(BaseModel):
    title: str = Field(default="新对话", min_length=1, max_length=128, description="会话标题")


class ConversationRename(BaseModel):
    title: str = Field(min_length=1, max_length=128, description="新的会话标题")


class ConversationMessageIn(BaseModel):
    client_request_id: str = Field(
        min_length=8, max_length=64, description="客户端生成的幂等请求 ID"
    )
    message: str = Field(min_length=1, max_length=4000, description="本轮用户消息")
    skill_mode: Literal["AUTO", "MANUAL", "NONE"] = Field(
        default="AUTO", description="本轮 Skill 选择模式"
    )
    skill_key: str | None = Field(default=None, pattern=r"^[a-z][a-z0-9-]{2,79}$")
    retry_of_message_id: int | None = Field(
        default=None,
        gt=0,
        description="对已终止的助手消息发起新的执行尝试；不创建新的用户消息",
    )

    @model_validator(mode="after")
    def validate_skill_selection(self) -> "ConversationMessageIn":
        if self.skill_mode == "MANUAL" and not self.skill_key:
            raise ValueError("MANUAL 模式必须提供 skill_key")
        if self.skill_mode != "MANUAL" and self.skill_key is not None:
            raise ValueError("只有 MANUAL 模式可以提供 skill_key")
        return self


class ToolRunOut(BaseModel):
    id: int = Field(description="工具运行记录 ID")
    message_id: int = Field(description="关联的助手消息 ID")
    tool_call_id: str = Field(description="模型生成的本轮工具调用 ID")
    tool_name: str = Field(description="服务端白名单中的工具名称")
    agent_task_id: str | None = Field(default=None, description="关联的专业 Agent 任务标识")
    status: str = Field(description="RUNNING、SUCCEEDED、FAILED 或 CANCELLED")
    duration_ms: int | None
    input_summary: str | None
    output_summary: str | None
    error_code: int | None
    created_at: datetime
    completed_at: datetime | None


class EvidenceOut(BaseModel):
    citation_id: str = Field(description="服务端登记的稳定引用编号，例如 K1 或 E1")
    source_type: str = Field(description="ERP、KNOWLEDGE 或已审核 MCP")
    resource_type: str = Field(description="来源资源类型或只读工具名")
    resource_id: str | None = Field(description="来源资源标识；来源无法精确定位时为空")
    knowledge_base_id: int | None = None
    document_id: int | None = None
    chunk_id: int | None = None
    title: str
    excerpt: str | None = Field(description="经当前权限复核后可展示的历史证据快照")
    source_version: int | None = Field(description="检索时的 Knowledge 文档版本")
    metadata: dict = Field(default_factory=dict, description="页码、标题及检索分数等非敏感元数据")
    observed_at: datetime
    access_status: str = Field(description="ACTIVE、STALE、FORBIDDEN、MISSING 或 UNAVAILABLE")
    source_agent: str | None = Field(default=None, description="产生该证据的专业 Agent")
    agent_task_id: str | None = Field(default=None, description="关联的专业 Agent 任务标识")


class AgentTaskRunOut(BaseModel):
    agent_name: str = Field(description="执行该任务的可信 Agent 名称")
    task_id: str = Field(description="父运行内稳定的任务标识")
    status: str = Field(description="任务当前状态或终态")
    duration_ms: int | None = Field(description="已完成任务耗时，单位毫秒")
    model_calls: int = Field(description="任务实际模型调用次数")
    tool_calls: int = Field(description="任务实际工具调用次数")
    evidence_count: int = Field(description="任务登记的有效证据数")
    error_code: int | None = Field(description="任务失败时的脱敏业务错误码")


class AgentRunOut(BaseModel):
    id: int = Field(description="Multi-Agent 父运行 ID")
    graph_type: str = Field(description="本轮实际执行的图类型")
    status: str = Field(description="父运行当前状态或终态")
    route_reason: str | None = Field(description="服务端 Router 的脱敏路由原因")
    total_duration_ms: int | None = Field(description="父运行端到端耗时，单位毫秒")
    tasks: list[AgentTaskRunOut] = Field(
        default_factory=list, description="该父运行下的 Agent 子任务"
    )
    event_seq: int = Field(default=0, description="该 Run 已发布事件的最大序号，用于 SSE 增量订阅")
    interrupt_reason: str | None = Field(default=None, description="中断或取消请求原因，不含敏感细节")


class SkillRunSummaryOut(BaseModel):
    id: int = Field(description="关联的 SkillRun ID")
    skill_id: int
    skill_key: str
    skill_name: str
    skill_version: int
    status: str
    selection_method: str | None = None
    selection_reason: str | None = None
    plan_id: int | None = None
    plan_step_key: str | None = None
    loaded_resources: list[str] = Field(default_factory=list)
    safe_error: str | None = None


class MessageOut(BaseModel):
    id: int = Field(description="消息 ID")
    role: str = Field(description="面向用户的 user 或 assistant 角色")
    content: str
    status: str = Field(description="本轮生成状态")
    request_id: str = Field(description="服务端生成的稳定运行 ID")
    retry_of_message_id: int | None = Field(default=None, description="重新执行关联的原助手消息 ID")
    created_at: datetime
    updated_at: datetime
    tool_runs: list[ToolRunOut] = Field(default_factory=list)
    evidences: list[EvidenceOut] = Field(default_factory=list)
    agent_runs: list[AgentRunOut] = Field(default_factory=list)
    skill_runs: list[SkillRunSummaryOut] = Field(default_factory=list)
    intent_status: dict | None = Field(default=None, description="该轮意图识别摘要")
    last_event_seq: int = Field(
        default=0,
        description="服务端已产生的事件水位，不是客户端已应用游标",
    )
    snapshot_event_seq: int = Field(
        default=0,
        description="已写入 PostgreSQL 的答案前缀对应的事件序号；F5 后应使用该值作为 after",
    )
    live: bool = Field(default=False, description="当前进程或租约证明执行者仍存活")
    interrupt_reason: str | None = Field(default=None, description="中断原因或 cancel_requested")
    can_retry: bool = Field(
        default=False,
        description="是否允许从该轮用户消息发起新的执行尝试；已成功的写工具默认不允许",
    )
    retry_denied_reason: str | None = Field(
        default=None,
        description="不允许重试时的用户可读原因；允许重试时为空",
    )
    can_reconnect: bool = Field(
        default=False,
        description="是否允许订阅原 Agent Run，不创建新消息",
    )
    can_cancel: bool = Field(default=False, description="是否允许请求取消仍在 RUNNING 的任务")
    debug_execution: bool = Field(default=False, description="服务端开发调试模式，前端仅用于提示")


class ConversationOut(BaseModel):
    id: int
    title: str
    status: str
    created_at: datetime
    updated_at: datetime


class ConversationDetailOut(ConversationOut):
    messages: list[MessageOut]


class ConversationListOut(BaseModel):
    items: list[ConversationOut]
    total: int
    page: int
    page_size: int
