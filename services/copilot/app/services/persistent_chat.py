from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass

from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.types import ModelMessage
from app.core.config import settings
from app.core.exceptions import AppError
from app.core.tenant import TenantContext
from app.graph.multi_agent import MultiAgentWorkflow
from app.graph.workflow import AgentRuntime
from app.models.conversation import MessageStatus
from app.repositories.conversations import ConversationRepository
from app.skills.chat import ChatSkillSession, skill_timeout
from app.skills.orchestration import MultiSkillChatSession


@dataclass(slots=True)
class PersistentTurn:
    conversation_id: int
    message_id: int
    request_id: str
    history: list[ModelMessage]
    duplicate_answer: str | None = None
    existing_running: bool = False


class PersistentChatService:
    def __init__(
        self, session: AsyncSession, context: TenantContext, workflow: MultiAgentWorkflow
    ) -> None:
        self.session = session
        self.repo = ConversationRepository(session, context.tenant_id, context.user_id)
        self.workflow = workflow

    async def prepare(
        self,
        conversation_id: int,
        content: str,
        client_request_id: str,
        request_id: str,
        retry_of_message_id: int | None = None,
    ) -> PersistentTurn:
        """短事务锁定会话并建立本轮占位；模型网络调用不持有数据库事务。"""
        try:
            await self.repo.recover_stale(settings.stale_run_seconds)
            conversation = await self.repo.get(conversation_id, lock=True)
            if conversation is None:
                raise AppError("会话不存在", code=40480, status_code=404)
            duplicate = await self.repo.find_request(conversation_id, client_request_id)
            if duplicate is not None:
                await self.session.commit()
                if duplicate.status == MessageStatus.RUNNING.value:
                    return PersistentTurn(
                        conversation_id,
                        duplicate.id,
                        duplicate.request_id,
                        [],
                        existing_running=True,
                    )
                if duplicate.status != MessageStatus.COMPLETED.value:
                    raise AppError(
                        "该请求已终止，请使用新的 client_request_id 重试",
                        code=40982,
                        status_code=409,
                    )
                return PersistentTurn(
                    conversation_id, duplicate.id, duplicate.request_id, [], duplicate.content
                )
            if await self.repo.running_message(conversation_id) is not None:
                raise AppError("该会话已有生成任务", code=40980, status_code=409)
            if retry_of_message_id is not None:
                history, assistant = await self._prepare_retry(
                    conversation_id, content, client_request_id, request_id, retry_of_message_id
                )
            else:
                history = await self._history_for_prompt(conversation_id)
                _, assistant = await self.repo.begin_turn(
                    conversation_id, content, client_request_id, request_id
                )
                history.append({"role": "user", "content": content})
            conversation.updated_at = __import__("datetime").datetime.now(
                __import__("datetime").UTC
            )
            await self.session.commit()
        except IntegrityError as exc:
            await self.session.rollback()
            raise AppError("重复请求或并发生成冲突", code=40981, status_code=409) from exc
        except BaseException:
            # 锁定会话后的任意异常都必须结束事务，否则连接归还前会一直持有行锁，
            # 让后续详情/聊天请求表现为无期限等待；取消异常也需要走同一清理路径。
            await self.session.rollback()
            raise
        return PersistentTurn(conversation_id, assistant.id, request_id, history)

    async def _prepare_retry(
        self,
        conversation_id: int,
        content: str,
        client_request_id: str,
        request_id: str,
        retry_of_message_id: int,
    ) -> tuple[list[ModelMessage], object]:
        from sqlalchemy import select

        from app.models.conversation import ToolRun
        from app.services.conversations import _can_retry, _retry_denied_reason

        failed = await self.repo.get_owned_message(conversation_id, retry_of_message_id)
        if failed is None or failed.role != "assistant":
            raise AppError("原助手消息不存在", code=40481, status_code=404)
        tool_runs = list(
            (
                await self.session.scalars(
                    select(ToolRun).where(
                        ToolRun.tenant_id == self.repo.tenant_id,
                        ToolRun.message_id == failed.id,
                    )
                )
            ).all()
        )
        if not _can_retry(failed.status, tool_runs):
            raise AppError(
                _retry_denied_reason(failed.status, tool_runs) or "当前任务不允许重新发送",
                code=40983,
                status_code=409,
            )
        source = failed
        seen = {failed.id}
        while source.retry_of_message_id is not None:
            parent_id = source.retry_of_message_id
            if parent_id in seen:
                raise AppError("重新执行关联存在循环", code=40984, status_code=409)
            seen.add(parent_id)
            parent = await self.repo.get_owned_message(conversation_id, parent_id)
            if parent is None or parent.role != "assistant":
                raise AppError("原任务关联已失效", code=40984, status_code=409)
            source = parent
        user = await self.repo.previous_user_message(conversation_id, source.id)
        if user is None:
            raise AppError("找不到对应的用户消息", code=40481, status_code=404)
        question = user.content
        if content.strip() != question.strip():
            raise AppError("重新发送必须使用原始用户消息", code=40984, status_code=409)
        history = await self._history_for_prompt(conversation_id, before_id=source.id)
        if not history or history[-1].get("role") != "user" or history[-1].get("content") != question:
            history.append({"role": "user", "content": question})
        assistant = await self.repo.begin_retry_assistant(
            conversation_id, client_request_id, request_id, retry_of_message_id
        )
        return history, assistant

    async def fail_before_run(self, turn: PersistentTurn, code: int) -> None:
        """Skill 选择或加载在 AgentRun 建立前失败时，收敛已创建的助手占位消息。"""
        await self.repo.finish_message(
            turn.message_id, content="", status=MessageStatus.FAILED.value, error_code=code
        )
        await self.session.commit()

    async def complete_without_run(self, turn: PersistentTurn, answer: str, runtime: AgentRuntime | None = None) -> bool:
        """参数澄清/取消不调用模型，也不建立虚假的 AgentRun 或 RUNNING SkillRun。"""
        if runtime is not None:
            for event in runtime.preflight_events:
                name, data = event["event"], event["data"]
                if name.startswith("tool_"):
                    await self.repo.record_tool_event(turn.conversation_id, turn.message_id, name, data)
                elif name == "evidence":
                    await self.repo.record_evidence(turn.conversation_id, turn.message_id, data)
        written = await self.repo.finish_message(
            turn.message_id,
            content=answer,
            status=MessageStatus.COMPLETED.value,
        )
        await self.session.commit()
        return written

    async def save_answer_snapshot(self, turn: PersistentTurn, content: str, event_seq: int) -> None:
        try:
            await self.repo.save_answer_snapshot(turn.message_id, content, event_seq)
        except Exception:
            return

    async def still_running(self, turn: PersistentTurn) -> bool:
        """异步意图/Skill 预检结束后读取数据库权威终态。"""
        message = await self.repo.get_owned_message(turn.conversation_id, turn.message_id)
        if message is None:
            return False
        await self.session.refresh(message)
        return message.status == MessageStatus.RUNNING.value

    async def _history_for_prompt(
        self, conversation_id: int, *, before_id: int | None = None
    ) -> list[ModelMessage]:
        rows = await self.repo.recent_completed_messages(conversation_id, before_id=before_id)
        knowledge_ids = {
            item.message_id
            for item in await self.repo.evidences(conversation_id)
            if item.source_type == "KNOWLEDGE" and (before_id is None or item.message_id < before_id)
        }
        return self._build_history(rows, knowledge_message_ids=knowledge_ids)

    @staticmethod
    def _build_history(rows, *, knowledge_message_ids: set[int] | None = None) -> list[ModelMessage]:
        """按完整 turn 从最近向前裁剪；用保守估算控制 Token 且不拆工具协议。"""
        from app.services.history_context import sanitize_history

        messages, _trace = sanitize_history(rows, knowledge_message_ids=knowledge_message_ids)
        turns: list[list[ModelMessage]] = []
        pending: list[ModelMessage] = []
        for item in messages:
            if item.get("role") == "user":
                if pending:
                    turns.append(pending)
                pending = [item]
            else:
                pending.append(item)
        if pending:
            turns.append(pending)
        selected: list[list[ModelMessage]] = []
        used = 0
        for turn in reversed(turns):
            size = sum(max(1, (len(str(item)) + 2) // 3) for item in turn)
            if selected and used + size > settings.conversation_context_tokens:
                break
            selected.append(turn)
            used += size
        return [item for turn in reversed(selected) for item in turn]

    async def events(
        self,
        turn: PersistentTurn,
        runtime: AgentRuntime,
        disconnected: Callable[[], Awaitable[bool]],
        skill_session: ChatSkillSession | MultiSkillChatSession | None = None,
    ) -> AsyncIterator[dict]:
        if turn.duplicate_answer is not None:
            yield {"event": "run_start", "data": self._ids(turn) | {"replayed": True}}
            yield {
                "event": "done",
                "data": self._ids(turn) | {"answer": turn.duplicate_answer, "replayed": True},
            }
            return
        runtime.protocol_messages = []
        runtime.disconnected = disconnected
        agent_run = await self.repo.begin_agent_run(
            turn.conversation_id, turn.message_id, turn.request_id
        )
        await self.session.commit()
        runtime.agent_run_id = agent_run.id
        yield {"event": "run_start", "data": self._ids(turn)}
        for preflight in runtime.preflight_events:
            async for output in self._record_event(preflight, turn, runtime, agent_run.id, skill_session):
                yield output
        if skill_session is not None:
            for event in skill_session.lifecycle_events():
                yield {"event": event["event"], "data": event["data"] | self._ids(turn)}
        completed = False
        terminal_written = False
        try:
            messages = skill_session.messages(turn.history) if skill_session is not None else turn.history
            async with skill_timeout(skill_session):
                stream = self.workflow.stream(messages, context=runtime)
                try:
                    async for event in stream:
                        async for output in self._record_event(
                            event, turn, runtime, agent_run.id, skill_session
                        ):
                            if output["event"] == "done":
                                completed = True
                                terminal_written = True
                            yield output
                finally:
                    await stream.aclose()
        except Exception as exc:
            if skill_session is not None:
                await skill_session.fail(exc, runtime, commit=False)
                yield {
                    "event": "skill_plan_error"
                    if isinstance(skill_session, MultiSkillChatSession)
                    else "skill_error",
                    "data": skill_session.public_data
                    | self._ids(turn)
                    | {
                        "status": "FAILED",
                        "message": (
                            skill_session.plan.safe_error
                            if isinstance(skill_session, MultiSkillChatSession)
                            else skill_session.row.safe_error
                        ),
                    },
                }
            code = exc.code if isinstance(exc, AppError) else 50268
            if isinstance(exc, AppError) and exc.code == 49900:
                status = MessageStatus.CANCELLED.value
            elif isinstance(exc, AppError) and exc.code == 50482:
                status = MessageStatus.TIMED_OUT.value
            else:
                status = MessageStatus.FAILED.value
            await self.repo.finish_message(
                turn.message_id, content="", status=status, error_code=code
            )
            await self.session.commit()
            await self.repo.finish_agent_run(agent_run.id, status=status, error_code=code)
            await self.session.commit()
            terminal_written = True
            raise
        finally:
            if not completed and not terminal_written:
                cancelled = await disconnected()
                status = runtime.termination_status or (
                    MessageStatus.CANCELLED.value if cancelled else MessageStatus.INTERRUPTED.value
                )
                code = runtime.termination_code or (49900 if cancelled else 50081)
                if skill_session is not None:
                    await skill_session.fail(asyncio.CancelledError(), runtime, commit=False)
                await self.repo.finish_message(
                    turn.message_id,
                    content="",
                    status=status,
                    error_code=code,
                )
                await self.session.commit()
                await self.repo.finish_agent_run(agent_run.id, status=status, error_code=code)
                await self.session.commit()

    async def _record_event(
        self,
        event: dict,
        turn: PersistentTurn,
        runtime: AgentRuntime,
        agent_run_id: int,
        skill_session: ChatSkillSession | MultiSkillChatSession | None,
    ) -> AsyncIterator[dict]:
        """记录一个 Graph 事件；Skill 校验发生在消息写成 COMPLETED 之前。"""
        name = str(event.get("event") or "message")
        raw = event.get("data")
        data = raw if isinstance(raw, dict) else {}
        if name.startswith("tool_"):
            await self.repo.record_tool_event(turn.conversation_id, turn.message_id, name, data)
            await self.session.commit()
        elif name == "evidence":
            await self.repo.record_evidence(turn.conversation_id, turn.message_id, data)
            await self.session.commit()
        elif name.startswith("agent_"):
            await self.repo.record_agent_event(agent_run_id, name, data)
            if isinstance(skill_session, MultiSkillChatSession):
                skill_session.record_agent_event(name, data)
            await self.session.commit()
        elif name.startswith("model_call_"):
            await self.repo.record_model_event(
                agent_run_id,
                name,
                data | {"request_id": turn.request_id},
            )
            await self.session.commit()
        if skill_session is not None and name == "message":
            return
        enriched = data | self._ids(turn)
        if name == "done":
            if not await self.still_running(turn):
                return
            written = await self.repo.finish_message(
                turn.message_id,
                content=str(data.get("answer") or ""),
                status=MessageStatus.COMPLETED.value,
                protocol_data=runtime.protocol_messages,
            )
            if not written:
                await self.session.rollback()
                return
            if skill_session is not None:
                await skill_session.complete(
                    str(data.get("answer") or ""),
                    data.get("usage"),
                    runtime,
                    commit=False,
                )
                enriched |= skill_session.public_data
            raw_usage = data.get("usage")
            await self.repo.finish_agent_run(
                agent_run_id,
                status="DEGRADED" if data.get("degraded") else "SUCCEEDED",
                usage=raw_usage if isinstance(raw_usage, dict) else None,
            )
            await self.session.commit()
            if skill_session is not None:
                yield {
                    "event": "skill_plan_done" if isinstance(skill_session, MultiSkillChatSession) else "skill_done",
                    "data": skill_session.public_data | self._ids(turn) | {
                        "status": skill_session.plan.status if isinstance(skill_session, MultiSkillChatSession) else "SUCCEEDED",
                    },
                }
                yield {"event": "message", "data": self._ids(turn) | {"delta": str(data.get("answer") or "")}}
        yield {"event": name, "data": enriched}

    @staticmethod
    def _ids(turn: PersistentTurn) -> dict:
        return {
            "request_id": turn.request_id,
            "conversation_id": turn.conversation_id,
            "message_id": turn.message_id,
        }
