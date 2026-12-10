# V16 执行可靠性与上下文一致性

日期：2026-12-10。仓库：`D:\learn\myProject\neorvion-erp`。

本文是 V16 的实现说明，不是生产验收证书。`docs/versions/v16.md` 记录的是腾讯云部署，与本次 Copilot/Knowledge 执行可靠性不是同一件事。

问题记录：[questions/0012-execution-context-memory-architecture.md](questions/0012-execution-context-memory-architecture.md)

审查原文保留在 [agent-memory-and-context-management.md](../architecture/agent-memory-and-context-management.md) 第 1～21 节；第 22 节只追加 V16 对照，不覆盖原缺陷描述。

## 1. 核心结论

V16 要解决的是：**预检已经确认的执行输入，必须用一份可序列化契约交给后台；后台用自己的数据库 Session 重新加载对象、重新鉴权、重新施加约束。**

不做业务 Task 表，不做长期记忆，不把普通 Chat 接到 PostgresSaver。那些能力建立在本次交接可靠之后。

## 2. 修复前架构

```mermaid
flowchart TD
    HTTP["chat_stream HTTP 预检<br/>api/v1/chat.py"] --> Prep["Intent / 售后 / Skill<br/>写在原 AgentRuntime"]
    Prep --> Test{"settings.is_test?"}
    Test -->|是| Bound["传入 bound_runtime"]
    Test -->|否| Drop["bound_runtime=None"]
    Bound --> Exec["_execute"]
    Drop --> Rebuild["新 AgentRuntime()"]
    Rebuild --> Lost["丢失 effective_task / Skill 白名单"]
    Exec --> SkillObj["ChatSkillSession.row 仍绑 HTTP Session"]
    SkillObj --> Commit["只 commit 后台 Session"]
    Commit --> Miss["SkillRun 可能仍 RUNNING"]
```

## 3. 修复后架构

```mermaid
flowchart TD
    HTTP["chat_stream<br/>services/copilot/app/api/v1/chat.py"] --> Prepare["PersistentChatService.prepare"]
    Prepare --> Live["ensure_live_run Hub+Lease<br/>services/copilot/app/services/chat_run.py"]
    Live --> Intent["_prepare_with_intent"]
    Intent --> Ctx["PreparedExecutionContext.capture<br/>services/copilot/app/execution/context.py"]
    Ctx --> Start["start_persistent_run"]
    Start --> BG["_execute 独立 AsyncSession"]
    BG --> Rebuild["rebuild_runtime_from_prepared"]
    Rebuild --> Reload["按 ID 重载 SkillRun/Plan"]
    Reload --> Auth["当前 IAM ∩ 治理 ∩ Skill 版本 ∩ 任务约束"]
    Auth --> Graph["PersistentChatService.events"]
    Graph --> Snap["周期性答案快照"]
    Graph --> Final["同一后台 Session 写 Message/Run/Skill 终态"]
```

## 4. PreparedExecutionContext

定义：`services/copilot/app/execution/context.py`

字段分五类。序列化里的 `allowed_tools` 只能收窄权限，不能授权新工具。Access Token 不进 Context。

| 类别 | 代表字段 | 来源 | 后台如何用 |
|---|---|---|---|
| 身份 | tenant_id, user_id, conversation_id, assistant_message_id, request_id | 程序确认 | 重建 TenantSession，校验归属 |
| 任务 | original_message, effective_task, confirmed_inputs | 用户输入 / 程序确认补参 | 写入新 Runtime.effective_task |
| Skill | skill_kind, skill_run_id, skill_version_id, plan_id, validated_input | 预检已落库 ID | 按 ID 重载，再 apply_runtime |
| 约束 | allowed_tools, max_model_calls, preflight_events | 预检快照 | 与当前治理求交；不重跑预检副作用 |
| 并发 | execution_generation, prepared_at, history_cutoff_message_id | 程序 | fencing；历史截止 |

禁止携带：HTTP Request、AsyncSession、ORM 实例、coroutine、Token 明文。

生成：HTTP `_prepare_with_intent` 成功后 `capture_prepared_context()`。

消费：`_execute` → 独立 Session 重建 Runtime → `reload_prepared_skill()`。

`start_persistent_run` **不再接受** `bound_runtime`。测试路径与生产路径相同。

## 5. HTTP Session 与后台 Session

```mermaid
sequenceDiagram
    participant HTTP as HTTP 请求 Session
    participant PG as PostgreSQL
    participant BG as 后台 open_run_session
    HTTP->>PG: 锁会话、写用户/助手占位、Intent/Pending/SkillRun 预检
    HTTP->>HTTP: commit 并关闭
    HTTP->>BG: PreparedExecutionContext JSON 可序列化字段
    BG->>PG: 按 ID 加载 SkillRun/Plan
    BG->>PG: Graph 执行与周期性 content 快照
    BG->>PG: 同一 Session 写 COMPLETED/FAILED/CANCELLED/INTERRUPTED
```

不能靠延长 HTTP Session 生命周期规避。ERP 外部调用与 Copilot 状态不是同一个数据库事务；已有 action 幂等、proposal revision、UNKNOWN、reconcile 保持不变。

## 6. 生命周期

消息：`RUNNING → COMPLETED | FAILED | CANCELLED | INTERRUPTED | TIMED_OUT`

预检：助手已 RUNNING，但还没有 AgentRun。此时 Hub + Redis Lease 证明“预检仍属于本 Worker”。`settle_running_message` 在无 Run 时先查 `hub.is_live` / `lease_alive`，命中则返回 `preflight_active`，不按年龄误杀。

后台：`events()` 创建 AgentRun 后进入 RUNNING 执行。

澄清：`complete_without_run`，不创建虚假 AgentRun。

订阅断开 ≠ 取消 Agent。取消走独立 cancel 接口。

终态竞争：条件 UPDATE 仅当仍为 RUNNING；旧 Worker 不得覆盖合法终态。

## 7. Redis

| Key | 用途 | TTL |
|---|---|---|
| `copilot:chat-lease:{tenant}:{message}` | 跨 Worker 存活证明；含 phase/generation | `chat_lease_seconds` |
| `copilot:chat-events:{tenant}:{message}` | SSE 补发缓冲 | lease × 20 |
| `copilot:chat-cancel:{tenant}:{message}` | 跨进程取消 | lease × 20 |

独立心跳协程续租，不依赖模型 token。Lease 过期不表示 ERP 已停止。进程被 IDE 断点暂停时，同进程心跳也会停；开发环境靠 Hub.is_live，生产仍超时。

fencing：`worker_instance_id` + `execution_generation`。旧协程发现 generation 已前进则退出，不写终态。

## 8. SSE

`GET /conversations/{id}/messages/{id}/events` 必须绑定 `subscribe_conversation_message`。

事件字段：保留 `run_id` = assistant message_id（兼容旧前端）；明确带 `conversation_id`、`message_id`、`sequence`。`agent_run_id` 在 Run 创建后出现。

游标：

- 服务端 `event_seq`：已产生水位
- `snapshot_event_seq`：已写入 PostgreSQL 的答案前缀对应序号
- 客户端 `after`：本页已应用的最大序号
- Redis Stream：可回放范围；出现缺口时发 `replay_gap`，不假装完整

F5：URL `/chat/:conversationId` 定位会话 → 拉详情 → 用快照正文 + `snapshot_event_seq` 订阅。前端 `restoreSubscribeAfter(seen, snapshot_event_seq)`，**不用** `last_event_seq` 当客户端游标。

## 9. 历史上下文

用户原文可进入 Prompt。历史 tool 结果标记为当时观察，库存/金额/状态必须重新查询。失权 Knowledge 按完整 turn 裁剪，保持 `tool_calls` ↔ `tool_call_id` 成对。审批结果不授予新操作权限。

## 10. Knowledge

```mermaid
flowchart TD
    Ask["stream_answer"] --> Lock["短事务 FOR UPDATE 会话行"]
    Lock --> Idem["client_request_id 查重"]
    Idem -->|COMPLETED 且原文相同| Replay["直接回放，不新建消息"]
    Idem -->|原文冲突| Conflict["40971"]
    Idem -->|STREAMING 中| Busy["40972"]
    Idem -->|无记录| StreamCheck["active STREAMING"]
    StreamCheck -->|120s 内| Reject["40970"]
    StreamCheck -->|过期| FailStale["收敛为 FAILED"]
    FailStale --> Insert["写入 USER+ASSISTANT 占位并 commit"]
    Insert --> LLM["检索与生成期间不持锁"]
    Regen["regenerate_of"] --> Cutoff["history_cutoff = 原助手 id"]
    Cutoff --> SQL["COMPLETED AND id < cutoff LIMIT"]
```

召回调优保持无状态，不接会话。

## 11. 与后续版本

V16 把执行输入变成可靠契约。V17 才把契约里的任务语义升级成业务 Task。V18 才做统一 Context Builder。

## 12. 数据库迁移

| 服务 | 文件 | 内容 | 脏数据 |
|---|---|---|---|
| Copilot | `alembic/versions/20261210_0020_v16_execution_constraints.py` | `snapshot_event_seq`；消息/SkillVersion 复合唯一；ToolRun/Evidence/Pending/PlanStep 复合 FK | 迁移 docstring 含只读审计 SQL；失败整迁回滚，不自动删除 |
| Knowledge | `alembic/versions/20261210_0013_v16_chat_idempotency.py` | `client_request_id`、`regenerate_of_message_id`；历史窗口索引；部分唯一幂等索引 | 新增可空列，不改写旧行 |

retry 消息 FK：Alembic `0019` 已有；V16 只在 ORM `Message` 上补声明，避免 Metadata 建库与迁移建库不一致。本窗口**未执行** `alembic upgrade`。

## 13. 六条回放场景

| 场景 | 期望 | 源码要点 | 测试 | 真实联调 |
|---|---|---|---|---|
| 一、售后时间补参 | 后台 `effective_task` 含原任务+确认日期，不能只剩「最近30days」 | Context.capture + apply_constraint_intersection | `test_prepared_context_does_not_serialize_secrets_or_sessions`；既有 `test_time_reply_resumes_pinned_skill_with_original_query` | UNVERIFIED |
| 二、完整新问题 | 不得被旧售后 Pending 抢占 | 既有 Pending 生命周期；R12 保护 origin_task | `test_complete_new_question_does_not_resume_pending_parameters` | UNVERIFIED |
| 三、金额排名 | AUTO 不得误入 `sales-order-review` 要 order_id | 既有能力匹配 | `test_auto_falls_back_before_input_collector_but_manual_explains_boundary` | UNVERIFIED |
| 四、Token 刷新 | 同一 `client_request_id` 不重复插入 | Copilot 请求体；Knowledge 幂等 | `auth-session.test.ts`；`test_begin_turn_replays_completed_idempotent_request` | UNVERIFIED |
| 五、F5 | URL 定位会话；存活重订，完成显示终态，缺口 `replay_gap` | `/chat/:id` + snapshot cursor | `restoreSubscribeAfter` 单元；路由存在 | 浏览器 UNVERIFIED |
| 六、断点 vs 生产 | 同进程 Hub 保活；生产租约超时；旧协程不覆盖终态 | Hub.is_live；条件 UPDATE | `test_debug_mode_holds_same_instance_only_when_hub_still_has_the_task`；`test_preflight_without_agent_run_is_alive_when_lease_exists` | 真断点 UNVERIFIED |

## 14. 测试结果（本机，2026-12-10）

| 命令 | 结果 |
|---|---|
| `uv run --directory services/copilot pytest tests -q --tb=line` | **260 passed, 16 skipped** |
| `uv run --directory services/knowledge pytest tests -q --tb=line` | **160 passed** |
| `pnpm --filter @neorvion/copilot test` | **89 passed / 22 files** |
| `pnpm --filter @neorvion/knowledge test` | **22 passed / 5 files** |
| `pnpm --filter @neorvion/shell test` | **33 passed / 12 files** |

Skipped 含 Copilot Postgres 集成：当前环境无隔离 `_test` 库或未指向该库，**不能**计为通过。未跑浏览器 E2E、未跑 `alembic upgrade`、未对真实模型/ERP 发售后补参。

V16 专用新增：`services/copilot/tests/test_v16_execution_reliability.py`（8）、`services/knowledge/tests/test_v16_chat_session.py`（7）、前端 `restoreSubscribeAfter`（2）。其余场景复用既有 after-sale / lifecycle / capability / evidence / persistence 测试，不是 50 条全新用例。

## 15. 明确未验证 / 未实施

UNVERIFIED：

- 真实 PostgreSQL 上 Metadata 与迁移约束完全一致
- 多 Worker fencing、进程崩溃后 reconcile
- IDE 断点暂停后生产租约超时与 Hub 差异
- 后台重载 SkillRun 后数据库终态（非 mock）
- 浏览器 F5 / 多标签 Knowledge 并发
- `intent_v15_mode=ENABLED` 时售后 origin 与 V15 同槽
- 真实 IAM 失权后历史 Knowledge 不再进 Prompt

未实施：V17 业务 Task、V18 Context Envelope/Query Rewrite/完整 tokenizer、长期记忆、PostgresSaver 普通 Chat、Redis 聊天正文缓存、临时会话 UI。

## 16. 兼容与迁移注意

- SSE `run_id` 仍等于助手 `message_id`。
- 旧前端若继续把 `last_event_seq` 当 `after`，运行中刷新仍可能漏前缀；新前端已改。
- Knowledge `client_request_id` 可空；旧客户端不传则无幂等。
- 复合 FK 在脏数据上会升级失败：先跑迁移文件头注释中的 SELECT，人工处理后再 upgrade。
- 默认 `intent_v15_mode=DISABLED` 未改。
