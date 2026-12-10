"""后台按稳定 ID 重载 Skill 执行对象，并重新校验当前权限。"""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.core.tenant import TenantContext
from app.execution.context import PreparedExecutionContext
from app.graph.workflow import AgentRuntime
from app.models.ecosystem import Skill, SkillExecutionPlan, SkillExecutionPlanStep, SkillRun
from app.skills.catalog import SkillCatalogEntry
from app.skills.chat import ChatSkillSession
from app.skills.classification import TaskClassifier
from app.skills.loader import SkillRuntimeLoader
from app.skills.orchestration import MultiSkillChatSession, PlannedSkill
from app.skills.selector import SkillSelection


async def reload_prepared_skill(
    session: AsyncSession,
    context: TenantContext,
    prepared: PreparedExecutionContext,
    runtime: AgentRuntime,
) -> ChatSkillSession | MultiSkillChatSession | None:
    """用后台 Session 重载 Skill；版本失效或归属不匹配时拒绝执行。"""
    if prepared.skill_kind == "none":
        return None
    task = prepared.effective_task or prepared.original_message
    if prepared.skill_kind == "single":
        return await _reload_single(session, context, prepared, runtime, task)
    return await _reload_multi(session, context, prepared, runtime, task)


def _selection(prepared: PreparedExecutionContext, entries: tuple[SkillCatalogEntry, ...]) -> SkillSelection:
    snapshot = prepared.selection_snapshot or {}
    return SkillSelection(
        entries,
        str(snapshot.get("method") or "RESUMED"),
        str(snapshot.get("reason") or "从预检交接契约恢复并重新校验权限"),
        float(snapshot.get("confidence") or 1.0),
        TaskClassifier().classify(prepared.effective_task or prepared.original_message),
        catalog_trace={"source": "prepared_execution_context"},
    )


async def _reload_single(
    session: AsyncSession,
    context: TenantContext,
    prepared: PreparedExecutionContext,
    runtime: AgentRuntime,
    task: str,
) -> ChatSkillSession:
    if prepared.skill_run_id is None or prepared.skill_version_id is None or prepared.skill_id is None:
        raise AppError("Skill 执行上下文不完整", code=50088, status_code=500)
    row = await session.scalar(
        select(SkillRun).where(
            SkillRun.tenant_id == context.tenant_id,
            SkillRun.user_id == context.user_id,
            SkillRun.id == prepared.skill_run_id,
        )
    )
    if row is None:
        raise AppError("Skill 运行记录不存在", code=40483, status_code=404)
    if row.conversation_id != prepared.conversation_id or row.message_id != prepared.assistant_message_id:
        raise AppError("Skill 运行记录不属于当前会话", code=40388, status_code=403)
    if row.skill_id != prepared.skill_id:
        raise AppError("Skill 运行记录与固定版本不一致", code=40987, status_code=409)
    if row.status not in {"CREATED", "RUNNING"}:
        raise AppError("Skill 运行已结束，不能继续执行", code=40985, status_code=409)
    loaded = await SkillRuntimeLoader(session, context).load_fixed_version(
        prepared.skill_id, prepared.skill_version_id, task
    )
    entry = SkillCatalogEntry(
        loaded.skill.id,
        loaded.version.id,
        loaded.skill.skill_key,
        loaded.skill.name,
        loaded.skill.description,
        loaded.version.version,
        dict(loaded.version.source_metadata or {}),
        tuple(loaded.version.required_permissions),
    )
    skill_session = ChatSkillSession(
        session,
        loaded,
        _selection(prepared, (entry,)),
        row,
        prepared.validated_input or dict(row.input_snapshot or {}),
    )
    skill_session.apply_runtime(runtime)
    return skill_session


async def _reload_multi(
    session: AsyncSession,
    context: TenantContext,
    prepared: PreparedExecutionContext,
    runtime: AgentRuntime,
    task: str,
) -> MultiSkillChatSession:
    if prepared.execution_plan_id is None:
        raise AppError("Skill Plan 执行上下文不完整", code=50088, status_code=500)
    plan = await session.scalar(
        select(SkillExecutionPlan).where(
            SkillExecutionPlan.tenant_id == context.tenant_id,
            SkillExecutionPlan.user_id == context.user_id,
            SkillExecutionPlan.id == prepared.execution_plan_id,
        )
    )
    if plan is None:
        raise AppError("Skill Plan 不存在", code=40483, status_code=404)
    if plan.conversation_id != prepared.conversation_id or plan.message_id != prepared.assistant_message_id:
        raise AppError("Skill Plan 不属于当前会话", code=40388, status_code=403)
    if plan.status not in {"CREATED", "RUNNING"}:
        raise AppError("Skill Plan 已结束，不能继续执行", code=40985, status_code=409)
    steps = list(
        (
            await session.scalars(
                select(SkillExecutionPlanStep)
                .where(
                    SkillExecutionPlanStep.tenant_id == context.tenant_id,
                    SkillExecutionPlanStep.plan_id == plan.id,
                )
                .order_by(SkillExecutionPlanStep.position)
            )
        ).all()
    )
    runs = list(
        (
            await session.scalars(
                select(SkillRun).where(
                    SkillRun.tenant_id == context.tenant_id,
                    SkillRun.plan_id == plan.id,
                )
            )
        ).all()
    )
    run_by_step = {item.plan_step_key: item for item in runs}
    planned: list[PlannedSkill] = []
    entries: list[SkillCatalogEntry] = []
    loader = SkillRuntimeLoader(session, context)
    for step in steps:
        run = run_by_step.get(step.step_key)
        if run is None:
            raise AppError("Skill Plan 步骤缺少运行记录", code=40987, status_code=409)
        loaded = await loader.load_fixed_version(step.skill_id, step.skill_version_id, task)
        planned.append(PlannedSkill(loaded, dict(step.input_snapshot or {}), run, step))
        entries.append(
            SkillCatalogEntry(
                loaded.skill.id,
                loaded.version.id,
                loaded.skill.skill_key,
                loaded.skill.name,
                loaded.skill.description,
                loaded.version.version,
                dict(loaded.version.source_metadata or {}),
                tuple(loaded.version.required_permissions),
            )
        )
    skill_session = MultiSkillChatSession(
        session,
        plan,
        planned,
        _selection(prepared, tuple(entries)),
        prepared.skill_agent_groups or [],
    )
    skill_session.apply_runtime(runtime)
    return skill_session


async def assert_skill_version_owned(
    session: AsyncSession, context: TenantContext, skill_id: int, version_id: int
) -> Skill:
    row = await session.scalar(
        select(Skill).where(Skill.tenant_id == context.tenant_id, Skill.id == skill_id)
    )
    if row is None:
        raise AppError("选中的 Skill 版本不可用", code=40483, status_code=404)
    return row
