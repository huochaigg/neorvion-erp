# V16 源码学习指南

面向：已经写过这段代码、现在要搞懂 Agent 执行底层、准备面试的开发者。

本文不是架构审查，也不是继续开发。目标是：**顺着 8 个真实问题，知道从哪进、断在哪、库里该看到什么。**

配套实现说明：[v16-execution-reliability.md](v16-execution-reliability.md)  
问题记录：[questions/0012-execution-context-memory-architecture.md](questions/0012-execution-context-memory-architecture.md)

## 0. 怎么用这份文档

1. 先读「总览」和「推荐学习顺序」，不要从第 40 个文件开始扫。
2. 每个问题按：场景 → 原理 → 源码 → 断点 → SQL/Redis → 面试。
3. 行号以当前仓库为准（提交 `56f4223` 之后）。代码若漂移，以函数名为准。
4. 状态标签：
   - **已实现**：源码里有，本机单测覆盖过。
   - **部分实现**：源码有守卫，能力不完整。
   - **未验证**：逻辑在，但没跑过多 Worker / 真库迁移 / 浏览器 E2E。
   - **未实施**：V17/V18 规划，不要当现成功能讲。

### 变更从哪来

工作区干净。V16 落在一笔提交，不是靠未提交 diff 猜的：

```
56f4223 feat(knowledge): v16 用可序列化执行契约交接预检与后台运行时+会话历史截止、幂等键与同会话单活跃生成
42 files changed, 2149 insertions(+), 157 deletions(-)
```

后一笔 `0954b6a` 是主题系统，与 V16 无关。

本地调试默认：Copilot `http://localhost:8013`，Knowledge 另端口。前端发消息走 `POST /api/v1/conversations/{id}/messages`。

---

## 总览：一次聊天里哪些串行、哪些并行

不要把整条链路想成一个同步函数。HTTP 预检结束后，**执行在另一个 asyncio Task 里跑**；浏览器只是订阅者。

```mermaid
flowchart TD
    A["前端 streamChat<br/>POST .../messages"] --> B["chat_stream<br/>api/v1/chat.py"]
    B --> C["PersistentChatService.prepare<br/>短事务：锁会话、写占位、commit"]
    C --> D["ensure_live_run<br/>Hub + Redis Lease<br/>phase=preparing"]
    D --> E["HTTP 同一请求内<br/>_prepare_with_intent<br/>Intent / Pending / Skill 预检"]
    E --> F{"需要模型执行?"}
    F -->|澄清/补参| G["complete_without_run<br/>不创建 AgentRun"]
    F -->|要跑 Agent| H["capture_prepared_context"]
    H --> I["start_persistent_run"]
    I --> J["asyncio.create_task(_execute)<br/>生产路径；测试则 await"]
    I --> K["同一 HTTP 连接 subscribe()<br/>跟直播事件"]
    J --> L["_execute 独立 Session"]
    L --> M["重建 Runtime + reload Skill"]
    M --> N["events() 才 begin_agent_run"]
    N --> O["Graph.stream 出 token"]
    O --> P["独立心跳 Task<br/>heartbeat_agent_run + touch_lease"]
    O --> Q["周期性 save_answer_snapshot"]
    O --> R["同一 Session 写终态"]
    K --> S["SSE 推给前端"]
    T["F5 GET .../events?after="] --> U["prepare_subscribe + Redis 回放"]
    V["Knowledge stream_answer"] --> W["短事务锁会话<br/>再释放锁调 LLM"]
```

并行关系（同一轮里同时活着的东西）：

| 任务 | 谁创建 | 和谁并行 |
|---|---|---|
| HTTP `event_stream` + `subscribe` | 原请求 | 后台 `_execute` |
| `_execute` Graph | `start_persistent_run` 的 Task | HTTP 订阅、心跳 |
| `_preparing_heartbeat` / `owned_heartbeat` | 另一个 Task | Graph；**不**跟 token 绑定 |
| Redis Stream 写入 | 执行协程里 `append_event_stream` | 订阅端 `xread` |
| Knowledge LLM | `_begin_turn` commit 之后 | 此时已不持会话行锁 |

---

## 推荐学习顺序

| 天 | 问题 | 先搞懂一句话 |
|---|---|---|
| 1 | 问题 1 | 预检结果必须变成 JSON 契约，不能传 Python 对象 |
| 1 | 问题 2 | 后台必须用新 Session 按 ID 重载 |
| 2 | 问题 3 + 4 | 助手 RUNNING ≠ 已有 AgentRun；Lease 不是分布式锁 |
| 3 | 问题 5 + 6 | 客户端游标 ≠ 服务端水位；取消 ≠ 断开 SSE |
| 4 | 问题 7 + 8 | 历史是当时观察；Knowledge 重生成要 cutoff |

第一个断点先打在问题 1：`chat.py` 的 `capture_prepared_context(...)`。

---

## 问题 1：Agent 执行上下文为什么会丢失？

### 1. 用户实际遇到了什么

对话：

1. 「分析近期售后情况」→ Copilot 问时间范围。
2. 「最近30days」→ 预检把原任务和日期写进 `runtime.effective_task`。
3. 后台重新 `AgentRuntime()` 后，模型只看见「最近30days」，当成全新查询。

测试环境曾经把 HTTP 上的 Runtime 直接传给后台（`bound_runtime`），所以单测是绿的，生产会丢。

### 2. 为什么会出现

HTTP 预检和后台执行不在同一个 Python 对象图里。预检写在 `AgentRuntime.effective_task`、`tools.allowed_tools`、`ChatSkillSession.row` 上。后台如果 `AgentRuntime()` 再 `apply_resolution_to_runtime`，补参文本和 Skill 白名单回不来。

`multi_agent.py` 用 `runtime.effective_task` **替换**最后一条 user 消息。契约丢了，模型输入就错了。

### 3. 通用原理

跨请求边界只能传**可序列化数据**。`AgentRuntime` 里有 `ToolRuntime`、Session、Token，不能 pickle 进后台。正确做法是：抽出身份 / 任务 / Skill 主键 / 约束快照，后台重新鉴权后再求交。预检白名单只能收窄，不能当新授权。

### 4. V16 方案（已实现）

`PreparedExecutionContext`（Pydantic，`extra="forbid"`）。HTTP 预检成功后 `capture_prepared_context()`；`start_persistent_run` **没有** `bound_runtime` 参数。后台 `_execute` 用 `_runtime_from_auth` 新建 Runtime，再 `apply_constraint_intersection` + `reload_prepared_skill`。Token 不进 Context。

### 5. 流程图

```mermaid
flowchart TD
    subgraph before [修复前]
    A1["HTTP 预检写 Runtime"] --> A2{"is_test?"}
    A2 -->|是| A3["传入 bound_runtime"]
    A2 -->|否| A4["bound_runtime=None"]
    A4 --> A5["新 AgentRuntime()"]
    A5 --> A6["effective_task 丢失"]
    end
    subgraph after [修复后]
    B1["HTTP 预检"] --> B2["capture_prepared_context"]
    B2 --> B3["start_persistent_run prepared_context"]
    B3 --> B4["_execute 新建 Runtime"]
    B4 --> B5["apply_constraint_intersection"]
    B5 --> B6["reload_prepared_skill 按 ID"]
    B6 --> B7["effective_task / 白名单仍在"]
    end
```

### 6. 核心文件阅读顺序

| 顺序 | 文件 | 类/方法 | 重点看什么 | 为什么 |
|---|---|---|---|---|
| 1 | `services/copilot/app/execution/context.py` | `PreparedExecutionContext`、`capture_prepared_context`、`apply_constraint_intersection` | 哪些字段进契约；`allowed_tools` 是交集 | V16 的中心对象 |
| 2 | `services/copilot/app/api/v1/chat.py` | `chat_stream` 约 386–505 行 | `ensure_live_run` → 预检 → capture → start | HTTP 入口 |
| 3 | `services/copilot/app/services/chat_run.py` | `start_persistent_run`、`_execute` 569–600 行 | 测试也重建；`skip_intent` 时不重跑预检 | 后台消费契约 |
| 4 | `services/copilot/app/execution/reload.py` | `reload_prepared_skill`、`_reload_single` | 按 tenant/user/id 加载，校验会话归属 | Skill 约束怎么回来 |
| 5 | `services/copilot/app/graph/workflow.py` | `AgentRuntime.effective_task` | 契约最终写回这个字段 | 模型真正吃什么 |

选读：`skills/loader.py` 的 `load_fixed_version`（钉住版本，不要求仍是 current）；`graph/multi_agent.py:643`（用 effective_task 替换 user 文本）。  
测试：`tests/test_v16_execution_reliability.py`。  
类型：`execution/__init__.py` 只再导出两个符号。

### 7. 核心代码

HTTP 侧交出契约（`chat.py`）：

```python
# chat_stream 内，预检成功且不是 Pending/澄清
prepared = capture_prepared_context(
    turn=turn,
    auth=auth,
    runtime=runtime,
    skill_session=_active_skill(skill_session),
    intent_resolution=intent_resolution,
    original_message=payload.message or "",
    skip_intent=True,
)
await start_persistent_run(..., prepared_context=prepared, skip_intent=True, live=live)
```

后台重建（`chat_run.py` `_execute`）：

```python
session = open_run_session(auth.context.tenant_id)  # 新 Session
runtime = _runtime_from_auth(auth, session, ...)    # 新 Runtime，新 Token 来自 auth
if prepared is not None and prepared.skip_intent:
    apply_constraint_intersection(runtime, prepared)
    skill_session = await reload_prepared_skill(session, auth.context, prepared, runtime)
    apply_constraint_intersection(runtime, prepared)  # Skill.apply_runtime 之后再收窄一次
```

求交（不能扩大）：

```python
# context.py apply_constraint_intersection
runtime.effective_task = prepared.effective_task
if prepared.allowed_tools is not None:
    tools.allowed_tools = tools.allowed_tools & frozenset(prepared.allowed_tools)
```

### 8. 数据结构

`PreparedExecutionContext` 必看字段：`original_message`、`effective_task`、`skill_kind`、`skill_run_id`、`skill_version_id`、`allowed_tools`、`max_model_calls`、`preflight_events`、`execution_generation`、`skip_intent`。

`AgentRuntime`（`workflow.py`）：`effective_task`、`preflight_events`、`tools: ToolRuntime`、`agent_run_id`（执行中才有）。

日志：`PREPARED_CONTEXT` / `RUNTIME_REBUILT` 打的是 `diagnostic_log()`，没有 Token。

### 9. 一次完整执行

用户发「最近30days」  
→ `POST .../messages` → `send_conversation_message` → `chat_stream`  
→ `prepare` 写入 RUNNING 助手  
→ `_prepare_with_intent` 恢复售后任务，设置 `runtime.effective_task`  
→ `capture_prepared_context` 把 effective_task、skill_run_id、allowed_tools 拷进 Pydantic  
→ `start_persistent_run` 创建后台 Task  
→ `_execute` 新 Session、新 Runtime、求交、reload Skill  
→ `events()` 建 AgentRun，Graph 用 effective_task 当本轮目标。

### 10. 怎么打断点（先这 4 个）

| # | 位置 | 语句 | 发什么 | 看什么 | 下一步 |
|---|---|---|---|---|---|
| 1 | `chat.py` `capture_prepared_context` 调用处 | `prepared = capture_prepared_context(...)` | 先「分析近期售后情况」，再「最近30days」 | `runtime.effective_task` 是否含原任务+日期 | Step Into capture |
| 2 | `context.py:172` | `return PreparedExecutionContext(...)` | 同上 | `effective_task`、`allowed_tools`、dump 里无 token | Step Over 回 chat_stream |
| 3 | `chat_run.py:449` | `start_persistent_run` 文档字符串下一行 | 同上 | 签名无 `bound_runtime`；生产走 `create_task` | 在 `_execute` 再打一个，F5 继续让 Task 跑起来 |
| 4 | `chat_run.py:596` | `apply_constraint_intersection(runtime, prepared)` | 同上 | 新 Runtime 的 `effective_task` 必须等于 prepared | Step Into reload |

跟踪后台：生产是 `current.task = asyncio.create_task(_execute(...))`。HTTP 协程接着 `subscribe()`。只在 `chat_stream` 里 Step Over，看不到 Graph。必须在 `_execute` 里另下一断点。

开发机断住 `_execute` 时，同进程心跳也会停，见问题 4。

### 11. 数据库 / Redis

预检刚结束、AgentRun 还没有时：

```sql
SELECT id, role, status, content, request_id
FROM copilot_messages
WHERE tenant_id = :tenant AND conversation_id = :conv
ORDER BY id DESC LIMIT 4;
-- 助手应为 RUNNING，content 仍可能为空

SELECT id, status, skill_id, skill_version_id, message_id
FROM copilot_skill_runs
WHERE tenant_id = :tenant AND message_id = :assistant_id;
```

Redis：此时已有 `copilot:chat-lease:{tenant}:{message}`，`phase` 为 `preparing`。

### 12. 怎么验证

- 正常：补参后模型 prompt 最后一条 user 是完整售后任务，不是「最近30days」。
- 异常：故意看 `prepared.effective_task is None`。
- 修复前：生产丢任务；测试因 bound_runtime 看起来正常。
- 测试：`test_start_persistent_run_does_not_accept_bound_runtime`、`test_prepared_context_does_not_serialize_secrets_or_sessions`、`test_prepared_tools_cannot_expand_current_governance`。既有 `test_time_reply_resumes_pinned_skill_with_original_query`。
- 未验证：真实模型 + ERP 售后补参 E2E。

### 13. 剩余不足

没有业务 Task 表。`confirmed_inputs` 目前主要是 `{"effective_task": True}` 标记，细槽位仍在 Pending/售后快照里。V17 才把「任务」升级成独立实体。

### 14. 面试

**30 秒：** 预检和执行拆开后不能传 Runtime。我们抽一份可序列化契约，后台重建 Runtime 并与当前权限求交。测试和生产走同一条路径。

**2 分钟：** 讲售后补参、`effective_task` 替换 user 消息、`allowed_tools` 只能 ∩、Token 不进 Context、`load_fixed_version` 钉版本但重新校验 IAM。

追问：为什么求交不是覆盖？Token 为什么不能放进 Context？`skip_intent=True` 后台还跑预检吗？（不跑。）Pydantic `extra="forbid"` 的作用？

---

## 问题 2：为什么 HTTP Session 不能传给后台？

### 1. 场景

预检在 HTTP Session 里 `flush` 出 `SkillRun`（CREATED/RUNNING）。后台只 `commit` 自己的 Session。HTTP 上那个 ORM 实例改成 SUCCEEDED，数据库里可能还是 RUNNING。

### 2. 原因

SQLAlchemy 实例绑在创建它的 `AsyncSession` 上。跨 Session 改属性不会自动 dirty 到另一个 Session。HTTP 请求结束后 Session 关闭，对象变成过期引用。

### 3. 原理

一个 AsyncSession ≈ 一块身份映射缓存 + 一条连接上的事务。对象 identity 按 `(class, pk)` 存在**那个** Session 里。后台要更新，必须用后台 Session `SELECT ... WHERE id=?` 再改。

不能靠「把 HTTP Session 活得更久」：模型调用要几十秒，占着请求连接和行锁。V16 明确：预检短事务 commit 关闭，执行另开 `open_run_session`。

ERP HTTP 调用和 Copilot 库**不是**同一事务。已有 action 幂等、proposal revision 仍单独保证。

### 4. 方案（已实现）

`open_run_session(tenant_id)` → `open_tenant_session`。`reload_prepared_skill` 用后台 Session 按 ID 加载 `SkillRun` / `SkillExecutionPlan`。`ChatSkillSession(session, loaded, ..., row)` 的 `session` 和 `row` 都来自后台。终态在 `PersistentChatService.events` 同一 Session 提交。

### 5. 流程图

```mermaid
flowchart TD
    subgraph before [修复前]
    H1["HTTP Session 创建 SkillRun"] --> H2["把同一 Python 对象塞进 ChatSkillSession"]
    H2 --> H3["后台 Session commit"]
    H3 --> H4["SkillRun 终态可能没写进库"]
    end
    subgraph after [修复后]
    B1["HTTP Session commit 关闭"] --> B2["只传 skill_run_id"]
    B2 --> B3["open_run_session"]
    B3 --> B4["SELECT SkillRun WHERE id"]
    B4 --> B5["complete 写在这个 Session"]
    B5 --> B6["Message / AgentRun / SkillRun 一起收敛"]
    end
```

### 6. 核心文件

| 顺序 | 文件 | 方法 | 看什么 |
|---|---|---|---|
| 1 | `chat_run.py` | `open_run_session`、`_execute` 开头 | 新 Session |
| 2 | `execution/reload.py` | `_reload_single` 59–94 行 | 归属校验 + 新对象 |
| 3 | `persistent_chat.py` | `events` 249–252、后续 finish | AgentRun 在这里创建 |
| 4 | `skills/chat.py` | `ChatSkillSession.complete` | 改的是传入的 session/row |
| 5 | `repositories/conversations.py` | `finish_message`、`heartbeat_agent_run` | 条件 UPDATE |

测试：`test_v16_execution_reliability.py` 不直接打真实跨 Session 落库（Postgres 集成常 skip）。**未验证：真实 PG 上 SkillRun 终态。**

### 7. 核心代码

```python
row = await session.scalar(
    select(SkillRun).where(
        SkillRun.tenant_id == context.tenant_id,
        SkillRun.user_id == context.user_id,
        SkillRun.id == prepared.skill_run_id,
    )
)
if row.conversation_id != prepared.conversation_id or row.message_id != prepared.assistant_message_id:
    raise AppError("Skill 运行记录不属于当前会话", code=40388, status_code=403)
loaded = await SkillRuntimeLoader(session, context).load_fixed_version(...)
skill_session = ChatSkillSession(session, loaded, ..., row, ...)
```

`events()`：

```python
agent_run = await self.repo.begin_agent_run(turn.conversation_id, turn.message_id, turn.request_id)
await self.session.commit()
runtime.agent_run_id = agent_run.id
```

### 8. 数据

| 表 | 谁写 | 何时 |
|---|---|---|
| `copilot_messages` 助手 RUNNING | HTTP `begin_turn` | 预检前 |
| `copilot_skill_runs` CREATED | HTTP 预检 | 预检中 |
| `copilot_agent_runs` RUNNING | 后台 `begin_agent_run` | Graph 开始 |
| 上述终态 | 后台同一 Session | Graph 结束 |

### 9. 执行过程

HTTP commit → 关闭依赖注入 Session → `_execute` `open_run_session` → reload SkillRun → `begin_agent_run` commit → Graph → `finish_message` + Skill complete + AgentRun SUCCEEDED/FAILED。

### 10. 断点

| # | 位置 | 看什么 |
|---|---|---|
| 1 | `chat_run.py:520` `open_run_session` | `id(session)` 与 HTTP `db` 不同 |
| 2 | `reload.py:59` `session.scalar(select(SkillRun)...)` | `row` 是新实例 |
| 3 | `persistent_chat.py:249` `begin_agent_run` | 此时才有 `copilot_agent_runs` 行 |
| 4 | `ChatSkillSession.complete` | `self.db is session` |

Step Into `open_run_session`，不要 Step Over 掉 Session 创建。

### 11. SQL

```sql
SELECT m.id, m.status AS msg, r.id AS run_id, r.status AS run, s.id AS skill_run, s.status AS skill
FROM copilot_messages m
LEFT JOIN copilot_agent_runs r ON r.tenant_id = m.tenant_id AND r.message_id = m.id
LEFT JOIN copilot_skill_runs s ON s.tenant_id = m.tenant_id AND s.message_id = m.id
WHERE m.tenant_id = :tenant AND m.id = :assistant_id;
```

执行中：msg=RUNNING，run=RUNNING，skill=RUNNING。结束后三者应一起离开 RUNNING。

### 12. 验证

澄清类回复走 `complete_without_run`，**没有** AgentRun，助手直接 COMPLETED。这是设计，不是漏写。  
测试：生命周期套件 + V16 签名测试。Postgres 终态 **UNVERIFIED**。

### 13. 不足

没有分布式事务覆盖 ERP。Skill 成功、ERP 超时仍靠工具幂等/UNKNOWN，不是 V16 新做的。

### 14. 面试

**30 秒：** ORM 对象属于 Session。后台按主键重载，在同一个后台 Session 里写 Message/Run/Skill 终态。

追问：expire_on_commit？merge() 能不能代替重载？（能但易把过期状态 merge 进去，V16 选择按 ID 加载并重验归属。）

---

## 问题 3：任务生命周期怎么管理？

### 1. 场景

发完消息立刻刷新：助手已是 RUNNING，但详情里没有 AgentRun。补偿任务若按「无 Run = 孤儿」处理，会把还在做 Intent 的请求打死。

补参澄清：「请提供时间范围」是完整回答，不该伪造一个 AgentRun。

### 2. 原因

预检窗口：消息先 RUNNING，AgentRun 在 `events()` 才创建。旧逻辑无 Run 只看年龄。

### 3. 原理

生命周期要分层：

- **消息状态**：用户看见的。
- **执行所有权**：谁还在跑（Hub / Lease）。
- **AgentRun**：真正进 Graph 之后才有。

「参数收集」是对话状态，不是一次模型 Run。用假 Run 会让取消、重试、费用统计全错。

注意：项目里**没有** `MessageStatus.PREPARING`。preparing 是 `ChatLiveRun.phase`。

### 4. 方案

消息枚举（`conversation.py`）：`RUNNING | COMPLETED | FAILED | CANCELLED | INTERRUPTED | TIMED_OUT`。

AgentRun 枚举另有 `SUCCEEDED | DEGRADED` 等，不要和消息混用。

SkillRun：`CREATED | RUNNING | SUCCEEDED | ...`。未就绪前不造 RUNNING SkillRun（Pending 表）。

`complete_without_run`：澄清直接 COMPLETED。  
`ensure_live_run`：预检就登记 Hub+Lease。  
`settle_running_message`：无 Run 时先 `hub.is_live` / `lease_alive`，命中则 `preflight_active`。

### 5. 流程图

```mermaid
flowchart TD
    P["prepare: 助手 RUNNING"] --> L["ensure_live_run phase=preparing"]
    L --> I["_prepare_with_intent"]
    I --> C{"澄清/Pending?"}
    C -->|是| W["complete_without_run COMPLETED<br/>无 AgentRun"]
    C -->|否| R["start_persistent_run phase=running"]
    R --> G["events: begin_agent_run"]
    G --> F["COMPLETED / FAILED / CANCELLED / INTERRUPTED / TIMED_OUT"]
    X["reconcile"] --> Y{"Hub 或 Lease?"}
    Y -->|有| Z["保持 RUNNING"]
    Y -->|无且过窗口| I2["INTERRUPTED"]
```

### 6. 核心文件

| 顺序 | 文件 | 方法 |
|---|---|---|
| 1 | `models/conversation.py` | `MessageStatus` |
| 2 | `persistent_chat.py` | `prepare`、`complete_without_run`、`events` |
| 3 | `chat_run.py` | `ChatLiveRun.phase`、`ensure_live_run` |
| 4 | `chat_reconcile.py` | `settle_running_message` |
| 5 | `api/v1/chat.py` | Pending 分支 `live.close()` 后 SSE done |

### 7. 核心代码

```python
# settle_running_message：无 AgentRun
if run is None:
    if hub.is_live(...) or await lease_alive(...):
        return message, "unknown", "preflight_active"
    # 年龄不足 → run_not_ready；过了 → INTERRUPTED missing_agent_run
```

`ChatLiveRun.is_live`：`task is None`（还在预检）视为活着；`task.done()` 才算结束。

### 8. 数据

SSE 里 `run_id` **等于** `message_id`（兼容旧前端）。真正的 AgentRun 主键是后来的 `agent_run_id`。

`SubscribeSnapshot.kind`：`live | terminal | unknown | unavailable`。unknown 不得假装 done 成功。

### 9. 过程

占位 RUNNING → phase preparing → 澄清则 COMPLETED 无 Run；否则 phase running → begin_agent_run → Graph → 条件 UPDATE 终态。

### 10. 断点

1. `ensure_live_run`：`phase="preparing"`，此时查库无 AgentRun。  
2. `complete_without_run`：澄清路径，确认不调用 `begin_agent_run`。  
3. `events` 的 `begin_agent_run`。  
4. `settle_running_message` 的 `preflight_active` 分支（可单测触发）。

### 11. SQL

```sql
SELECT id, status FROM copilot_messages WHERE id = :assistant_id;
SELECT id, status, worker_instance_id, heartbeat_at, lease_until
FROM copilot_agent_runs WHERE message_id = :assistant_id;
```

预检中：第一行 RUNNING，第二行空。这是正常窗口。

### 12. 验证

测试：`test_preflight_without_agent_run_is_alive_when_lease_exists`、`test_unknown_subscribe_snapshot_does_not_emit_done`、`test_message_status_includes_interrupt_and_timeout`。

### 13. 不足

没有独立「业务任务」状态机。消息 RUNNING 仍可能对应售后补参或 Graph，要靠 Pending/Intent 行区分。V17。

### 14. 面试

**30 秒：** 先有消息占位，后有 AgentRun。补参不是 Run。存活看 Hub/Lease，不看有没有 Run 行。

追问：SSE 断开取消 Run 吗？（否。）INTERRUPTED 和 CANCELLED 区别？

---

## 问题 4：Redis Lease、Heartbeat、Fencing

### 1. 场景

模型 30 秒不出 token。心跳若挂在 token 循环上，Lease 过期，另一个 Worker 把活任务当孤儿 INTERRUPTED。  
IDE 断点会停掉整个事件循环，心跳也停。

### 2. 原因

跨进程无法看对方的 `asyncio.Task`。只能用带 TTL 的存活证明。TTL 心跳必须独立于业务事件。

### 3. 原理

Lease ≠ 分布式锁：

| | 锁（SETNX） | 本项目 Lease |
|---|---|---|
| 目的 | 互斥进入临界区 | 证明「我还活着」 |
| 丢了 | 别人可以抢锁 | reconcile 才收敛终态 |
| fencing | 常靠 fencing token | PG `worker_instance_id` + `execution_generation` |

权威在 PostgreSQL。Redis 挂了：`touch_lease` 失败只打日志；心跳仍写 `copilot_agent_runs.heartbeat_at`。

### 4. 方案（部分：断点场景文档化，未做跨进程真实验证）

Key（`chat_run.py`）：

| Key | 类型 | TTL |
|---|---|---|
| `copilot:chat-lease:{tenant}:{message}` | STRING JSON | `chat_lease_seconds` 默认 90，代码 `max(30, …)` |
| `copilot:chat-events:{tenant}:{message}` | STREAM | `lease * 20`，至少 300s |
| `copilot:chat-cancel:{tenant}:{message}` | STRING `"1"` | 同上 |

Lease JSON：`instance_id`、`request_id`、`seq`、`agent_run_id`、`execution_generation`、`phase`、`heartbeat_at`。

心跳 Task：预检 `_preparing_heartbeat`；执行 `owned_heartbeat`。后者先 `heartbeat_agent_run`（WHERE `worker_instance_id == WORKER_INSTANCE_ID`），`rowcount=0` 则 `live.cancel.set()`。

`WORKER_INSTANCE_ID = f"{pid}:{uuid8}"` 进程启动时生成。

Debug：`settings.debug_execution_enabled()` 开发机默认真；生产 false。`hub.is_live` 在 task 未 done 时为真（断点也算）。生产无 Hub，只靠租约，会超时。**这是刻意差异，不是漏修。**

### 5. 流程图

```mermaid
flowchart TD
    W1["Worker A ensure_live_run"] --> H["heartbeat Task 每 10s"]
    H --> R["SET lease TTL 90s"]
    H --> P["UPDATE agent_runs heartbeat<br/>AND worker_instance_id=A"]
    P -->|0 行| C["失去所有权，cancel"]
    W2["Worker B reconcile"] --> L{"GET lease?"}
    L -->|有| K["不动"]
    L -->|无且 Hub 无| I["条件 UPDATE INTERRUPTED"]
```

### 6. 核心文件

`chat_run.py`：`touch_lease`、`owned_heartbeat`、`WORKER_INSTANCE_ID`。  
`repositories/conversations.py:340`：`heartbeat_agent_run`。  
`chat_reconcile.py`：`run_is_alive`、`interrupt_run`。  
`core/config.py`：`chat_heartbeat_seconds=10`、`chat_lease_seconds=90`、`debug_execution_enabled`。

### 7. 核心代码

```python
result = await self.session.execute(
    update(AgentRun).where(
        AgentRun.id == run_id,
        AgentRun.status == "RUNNING",
        AgentRun.worker_instance_id == WORKER_INSTANCE_ID,
    ).values(heartbeat_at=now, lease_until=..., event_seq=event_seq)
)
return bool(result.rowcount)  # False → 旧 Worker 停手
```

`interrupt_run` 同样 `WHERE status == RUNNING`，已完成的不会被覆盖。

### 8. 数据

进程内 `ChatLiveRun.execution_generation`；Redis 同步该字段。SSE payload 带 `execution_generation`。

### 9. 过程

预检 SET lease phase=preparing → 执行改 phase=running 并换心跳 Task → 每 10s 续 PG+Redis → 对端 GET lease 判断活 → 进程死则 TTL 到期 → reconcile INTERRUPTED。

### 10. 断点

1. `touch_lease`：看 JSON body。  
2. `owned_heartbeat` 的 `owned = await heartbeat_agent_run`。  
3. `interrupt_run` 的条件 UPDATE（用单测或停 Worker 更安全，别在生产扫）。

观察：断住 Graph 时心跳协程是否也停（会）。不要指望断点期间 Redis TTL 还被刷新。

### 11. Redis / SQL

```text
GET copilot:chat-lease:7:90
TTL copilot:chat-lease:7:90
XRANGE copilot:chat-events:7:90 - + COUNT 5
GET copilot:chat-cancel:7:90
```

```sql
SELECT id, status, worker_instance_id, heartbeat_at, lease_until, event_seq, interrupt_reason
FROM copilot_agent_runs WHERE message_id = :id;
```

只读。不要 FLUSHDB。

### 12. 验证

测试：`test_debug_mode_holds_same_instance_only_when_hub_still_has_the_task`、`test_production_rejects_debug_timeout_exemption`、`test_legacy_running_without_lease_fields_is_not_alive`。  
多 Worker / 真崩溃 **UNVERIFIED**。

### 13. 不足

Lease 不是强 fencing 锁。两个进程理论上能各跑一会儿 Graph，靠 PG 条件 UPDATE 和 heartbeat rowcount 停手。没有 Redlock。

### 14. 面试

**30 秒：** Redis Lease 证明存活，PostgreSQL 条件更新做 fencing。心跳独立于 token。

追问：Lease 和锁区别？断点为什么开发不过期、生产过期？Redis 挂了怎么办？

---

## 问题 5：SSE 断线与刷新恢复

### 1. 场景

生成到一半 F5。旧前端拿详情里的 `last_event_seq`（服务端已产生水位，例如 40）当 `after`。运行中正文没落库，Redis 又从 1 开始。结果：前缀丢失，或 replay 对不上。

另一 bug：GET events 装饰器曾绑在 `_sse_chunk_is_terminal` 上，浏览器进错函数。

### 2. 原因

三种序号被混成一种：

1. 服务端已产生：`ChatLiveRun.seq` / `AgentRun.event_seq`
2. 已持久化前缀：`Message.snapshot_event_seq`
3. 本页已应用：前端 `seenSeq` → 查询参数 `after`

客户端不能用「服务器最新」当游标，否则等于告诉服务器「1..40 我都有了」，其实一页都没画。

### 3. 原理

SSE 是推送，不是资源版本号。重连应对「我已消费到哪」。持久化快照应对「事件缓冲已经裁掉」。缺口要明确 `replay_gap`，不要假装连续。

### 4. 方案（已实现；浏览器 E2E 未验证）

- 路由绑 `subscribe_conversation_message`（`conversations.py:75`）。
- 周期性 `save_answer_snapshot(content, event_seq)`，约每 `max(2, heartbeat)` 秒，不每个 token 写。
- 前端 F5：`/chat/:conversationId` → 详情草稿 = `message.content` → `after = restoreSubscribeAfter(seen, snapshot_event_seq)`。
- Hub 无此进程时：`replay_redis_events`；若 `replayed[0].seq > after+1` 发 `replay_gap`。
- 订阅断开只结束 iterator，不 `request_cancel`。

### 5. 流程图

```mermaid
flowchart TD
    F5["浏览器 F5 /chat/12"] --> D["GET 会话详情"]
    D --> S["草稿 = message.content"]
    D --> C["after = snapshot_event_seq"]
    C --> E["GET .../events?after=12"]
    E --> P["prepare_subscribe"]
    P -->|已终态| T["直接 done"]
    P -->|live| R["Hub log 或 Redis XRANGE seq>after"]
    R --> G{"首包 seq > after+1?"}
    G -->|是| Gap["replay_gap"]
    G -->|否| Live["接 waiters 直播"]
```

### 6. 核心文件

| 顺序 | 文件 | 方法 |
|---|---|---|
| 1 | `api/v1/conversations.py` | `subscribe_conversation_message` |
| 2 | `chat_run.py` | `subscribe`、`replay_redis_events`、`publish` |
| 3 | `repositories/conversations.py` | `save_answer_snapshot` |
| 4 | `apps/copilot/src/lib/chatMessages.ts` | `restoreSubscribeAfter` |
| 5 | `apps/copilot/src/pages/CopilotPage.tsx` | 恢复 effect 约 179–216 行 |

选读：`apps/copilot/src/api/chat.ts` `subscribeChatRun`；`App.tsx` 路由 `/chat/:conversationId`。

### 7. 核心代码

```python
# subscribe() 无 Hub 时
if after > 0 and replayed and replayed[0][0] > after + 1:
    yield after, "replay_gap", {"after": after, "available_from": replayed[0][0], ...}
```

```ts
export function restoreSubscribeAfter(seenSeq, snapshotEventSeq?) {
  let applied = 0;
  for (const value of seenSeq) if (value > applied) applied = value;
  return Math.max(applied, snapshotEventSeq ?? 0);
}
```

`publish()` 写入 `event_id`、`sequence`、`run_id=message_id`、`conversation_id`、`execution_generation`。

### 8. 数据

详情 DTO：`last_event_seq` 仍来自 AgentRun（产生水位）；`snapshot_event_seq` 才是恢复游标。混用就是 R04。

### 9. 过程

token → `publish` seq++ → Redis XADD → 偶发 UPDATE content+snapshot_event_seq → F5 读 content 和 snapshot → GET events?after=snapshot → 只补后续。

### 10. 断点

1. `subscribe_conversation_message`：确认 `after`、`snapshot.kind`。  
2. `save_answer_snapshot`：看 `event_seq` 与 content 前缀。  
3. 前端 `restoreSubscribeAfter`：F5 时 `live.snapshot_event_seq`。  
4. `replay_gap` 分支（可把 after 设很小、等 Stream maxlen 裁掉后测；日常不一定碰到）。

前端 `rememberEventSeq` 去重：同一 sequence 不二次追加。

### 11. SQL / Redis

```sql
SELECT id, status, left(content, 80), snapshot_event_seq
FROM copilot_messages WHERE id = :assistant_id;
SELECT event_seq FROM copilot_agent_runs WHERE message_id = :assistant_id;
```

`snapshot_event_seq` 应 ≤ `event_seq`。F5 的 after 用前者。

```text
XRANGE copilot:chat-events:7:90 - +
```

字段：`seq`、`event`、`data`（JSON）。

### 12. 验证

测试：`test_events_route_binds_subscribe_handler`、`test_events_http_no_longer_requires_chunk_query`、`test_subscribe_replays_and_deduplicates_by_sequence`、`restoreSubscribeAfter` vitest。  
浏览器 F5 **UNVERIFIED**。

### 13. 不足

快照不是逐 token。刷新仍可能少最近 2 秒字。Stream `maxlen=chat_event_log_max`（2000），更早事件靠快照+gap。没有 PostgresSaver 做普通 Chat 精确 resume。

### 14. 面试

**30 秒：** 三种游标分开。恢复用已应用序号和已落库快照，不用服务器最新水位。

追问：Last-Event-ID 和 after 谁大听谁（代码 `max`）。`run_id` 为什么等于 message_id？

---

## 问题 6：幂等、重试、取消

### 1. 场景

Token 过期，前端静默刷新后用**同一个** `client_request_id` 重放，不能插入第二轮。  
用户点「重新发送」必须新 `client_request_id`，并带 `retry_of_message_id`。  
点取消应停 Graph，关 SSE 不应停 Graph。  
已经成功跑过可能写 ERP 的工具，不能当安全重试。

### 2. 原因

网络重试和用户重试语义不同。副作用发生后「再跑一遍」不是幂等，是二次执行。

### 3. 原理

四个 ID：

| ID | 谁生成 | 作用 |
|---|---|---|
| `client_request_id` | 前端，一次用户意图稳定 | 插入幂等 |
| `request_id` | 服务端 `stream_request_id` | 追踪/日志 |
| `message_id` | 助手行主键 | SSE `run_id` |
| `agent_run_id` | Graph 开始 | 心跳/费用 |
| `retry_of_message_id` | 新助手指向旧助手 | 血缘，不是同一行复活 |

取消是合作式信号（Event + Redis flag），不是 kill -9。

### 4. 方案

`prepare`：`find_request` 命中 RUNNING → `existing_running` 改为订阅；COMPLETED 回放正文；其他终态 40982 要求换新 id。  
唯一约束：`(tenant, conversation, client_request_id, role)`。  
重试：`_can_retry` 仅 FAILED/INTERRUPTED/TIMED_OUT/CANCELLED，且无非白名单读工具的 SUCCEEDED/UNKNOWN 等。  
取消：`POST .../cancel` → `request_cancel` → Redis + `live.cancel`；Graph `disconnected/cancel_requested` 看到后收敛 CANCELLED。

Token 刷新：`fetchWithAuthRecovery` 复用同一 body。Knowledge 同理，冲突 40971。

### 5. 流程图

```mermaid
flowchart TD
    Req["同一 client_request_id"] --> F["find_request"]
    F -->|RUNNING| Sub["当重连，不新建"]
    F -->|COMPLETED| Replay["回放 duplicate_answer"]
    F -->|FAILED 等| Err["40982 换新 id"]
    F -->|无| New["begin_turn"]
    Retry["用户点重试"] --> NewId["新 client_request_id + retry_of"]
    NewId --> Safe{"副作用工具?"}
    Safe -->|有| Deny["40983"]
    Safe -->|无| NewAsst["新助手行，血缘指向旧"]
    Cancel["POST cancel"] --> Flag["SET chat-cancel"]
    Flag --> Stop["Graph 合作式退出"]
```

### 6. 核心文件

`persistent_chat.py` `prepare` / `_prepare_retry`。  
`conversations.py` `_can_retry`。  
`chat_run.py` `request_cancel`。  
`apps/copilot/src/api/chat.ts` `streamChat`。  
`apps/copilot/src/api/auth-session.test.ts` 同 id 重放。

### 7. 核心代码

```python
if duplicate.status == MessageStatus.RUNNING.value:
    return PersistentTurn(..., existing_running=True)
if duplicate.status != COMPLETED:
    raise AppError(..., code=40982)
return PersistentTurn(..., duplicate.content)  # 回放
```

```python
_SAFE_RETRY_READ_TOOLS = {"list_sales_orders", "get_inventory", "list_after_sales", ...}
# 白名单外且状态在 SUCCEEDED/RUNNING/UNKNOWN/CANCELLED/FAILED → 拒绝
```

### 8. 数据

Copilot `client_request_id` 非空。Knowledge 可空（旧客户端无幂等）。

### 9. 过程

发送 → UUID 一次 → 刷新 Token 仍该 UUID → 服务端命中同一助手。  
取消 → Redis `copilot:chat-cancel:{t}:{m}` → `_execute` 循环里 `cancel_flag_raised` → CANCELLED。

### 10. 断点

1. `prepare` 的 `duplicate` 分支。  
2. `_prepare_retry` 的 `_can_retry`。  
3. `request_cancel`。  
发两次相同 `client_request_id` 看第二次是否 409 或回放。

### 11. SQL

```sql
SELECT id, role, status, client_request_id, retry_of_message_id, request_id
FROM copilot_messages
WHERE tenant_id = :t AND conversation_id = :c
ORDER BY id;
```

### 12. 验证

`test_persistent_request_requires_idempotency_fields`、`test_duplicate_running_request_resubscribes_instead_of_409`、`test_retry_policy_allows_interrupted_read_and_blocks_succeeded_tools`、`auth-session.test.ts`。  
写工具成功后的人工重试拦截：有单测；真 ERP 副作用 **UNVERIFIED**。

### 13. 不足

幂等在「同一助手消息」，不是「同一 ERP 单据」。Proposal/Execution 另有自己的 `client_request_id`。取消无法撤回已 SUCCEEDED 的外部副作用。

### 14. 面试

**30 秒：** 网络重试复用 client_request_id；用户重试换新 id 并检查副作用；取消是信号不是杀进程。

---

## 问题 7：如何防止历史上下文污染？

### 1. 场景

昨天查库存 1000。今天再问售后，模型把 1000 当「现在还有」。  
或：知识库权限收回后，旧回答里的制度原文又进了 Prompt。

### 2. 原因

`protocol_data` 整轮恢复 assistant/tool 消息。对模型来说，tool 结果看起来就是当前观察。展示层重验 Evidence ≠ Prompt 重验。

### 3. 原理

聊天历史是**日志**，不是**当前世界状态**。实时量必须再调工具。失权材料按完整 turn 裁（user+assistant+tools 一起），否则 `tool_calls` 缺 `tool` 会让协议损坏、模型乱补。

### 4. 方案（部分）

`history_context.sanitize_history`：

- 只收 COMPLETED。
- 含失权 Knowledge 的 turn：user 保留，assistant 换成提示句，去掉正文。
- 其他 tool 包 `<historical_observation stale="true">`。
- `_build_history` 再按估算 token **整 turn** 裁剪。

未做：业务 Task 级隔离（A 任务历史不进 B）。那是 V17。R12 只保护售后 `origin_task` 不被 V15 槽位覆盖。

### 5. 流程图

```mermaid
flowchart TD
    Rows["recent_completed_messages"] --> K["evidences 里 KNOWLEDGE 的 message_id"]
    K --> S["sanitize_history"]
    S --> T{"该 turn 失权?"}
    T -->|是| Drop["user + 提示，不含制度原文"]
    T -->|否| Mark["tool 标记 historical_observation"]
    Mark --> Cut["按 turn 估算裁剪，不拆对"]
    Cut --> Prompt["发给模型"]
```

### 6. 核心文件

`history_context.py`、`persistent_chat.py` `_history_for_prompt` / `_build_history`。  
选读：`intent/store.py` 保留 `origin_task`。  
测试：`test_history_wraps_tool_results_and_keeps_pairs`、`test_history_drops_unauthorized_knowledge_turn`、既有 `test_history_evidence_*`。

### 7. 核心代码

```python
if role == "tool":
    wrapped = (
        '<historical_observation stale="true">\n'
        f"{content}\n该结果不是当前实时数据。\n"
        "</historical_observation>"
    )
```

失权 turn 不把 protocol 里的保密正文放进 `messages`。

### 8. 数据

`copilot_messages.protocol_data` JSONB：模型协议副本。  
`copilot_evidences.source_type == "KNOWLEDGE"` 用来找要裁的 message_id。  
没有单独的 `observed_at` 字段写进 Prompt；时效靠这段固定中文说明。Evidence 表自身仍有来源时间（展示用）。

### 9. 过程

新一轮 `prepare` → `_history_for_prompt` → sanitize → 当前 user 文本另附 → 预检/Graph。

### 10. 断点

1. `sanitize_history` flush：`pending_has_knowledge`。  
2. `_mark_historical_tools`。  
3. `_build_history` 裁剪循环（过长会话时）。

用「先查库存再问售后」最容易看见 tool 包装。

### 11. SQL

```sql
SELECT id, role, status, jsonb_typeof(protocol_data) 
FROM copilot_messages WHERE conversation_id = :c ORDER BY id;
SELECT message_id, source_type FROM copilot_evidences WHERE conversation_id = :c;
```

### 12. 验证

单测已过。真实 IAM 收回知识库后再发消息 **UNVERIFIED**。模型是否遵守「必须重查」无法单测保证。

### 13. 不足

V17 任务隔离未做。V18 统一 Context Envelope / 摘要未做。包装是提示，不是硬拦截工具幻觉。

### 14. 面试

**30 秒：** 历史 tool 当当时观察；失权知识按 turn 挖掉并保持协议成对。不做长期记忆。

追问：为什么不按条删 assistant？审批结果为什么不能当新权限？

---

## 问题 8：Knowledge 多轮会话正确性

### 1. 场景

消息 1–2 是问答 A，3–4 是问答 B。对消息 2 点「重新生成」，若历史只 `exclude` 当前助手，消息 3–4 会进 Prompt，「看见未来」。  
两个标签页同时问，STREAMING 互串。Token 刷新重复插入。

### 2. 原因

历史在应用层滤，SQL 无 cutoff。无 `client_request_id`。无会话行锁。生成中途崩溃会留下永久 STREAMING。

### 3. 原理

重生成是「在时间 T 重新回答」，历史必须 `id < T`。幂等键在「同一问」；用户主动重问要换键。LLM 期间不要握着行锁。召回调优是单次检索评测，接会话会污染指标。

### 4. 方案（已实现；真并发 E2E 未验证）

`history_window`：SQL `COMPLETED AND id < before_id LIMIT`，再 reverse 成时间正序。  
`regenerate_of` → `history_cutoff = original.id`，问题文本取原助手前一条 USER。  
`client_request_id` 部分唯一索引。COMPLETED 同文回放；不同文 40971；STREAMING 中 40972；其他终态 40973。  
`lock_conversation` FOR UPDATE；120s 内第二活跃 STREAMING → 40970；更老 STREAMING 先标 FAILED。  
commit 后才检索/LLM。  
评测 `build_rag_messages` 仍无会话状态；V16 只删了会折叠相同问句的逻辑，让多轮相同问题都保留。  
**Query Rewrite 未实施（V18）。**

Knowledge 消息状态是 `STREAMING|COMPLETED|FAILED|CANCELLED`，没有 Copilot 那套 INTERRUPTED。

### 5. 流程图

见 [v16-execution-reliability.md](v16-execution-reliability.md) 第 10 节。不要画成「带会话的 RAG 调优」。

### 6. 核心文件

| 顺序 | 文件 | 方法 |
|---|---|---|
| 1 | `services/knowledge/app/services/chat.py` | `stream_answer`、`_begin_turn`、`_history_messages` |
| 2 | `repositories/rag.py` | `history_window`、`find_request`、`lock_conversation`、`active_streaming` |
| 3 | `models/rag.py` | `client_request_id`、`regenerate_of_message_id` |
| 4 | `schemas/rag.py` | `ChatAskIn` |
| 5 | `evaluation/prompt.py` | `build_rag_messages` 仍无状态 |

前端：`apps/knowledge/src/pages/ChatPage.tsx` 每次 ask 新 UUID（主动新问）；自动重放需复用同一 id。

### 7. 核心代码

```python
if regenerate_of is not None:
    history_cutoff = original.id
    # 问题改为 cutoff 前最近 USER
rows = await self.conversations.history_window(..., before_id=before_id, limit=keep+2)
```

### 8. 数据

表名是 Knowledge 库的 `messages` / `conversations`，不是 `copilot_*`。  
索引：`ix_messages_history_window`、`uq_messages_idempotency`（`client_request_id IS NOT NULL`）。

### 9. 过程

`ask` → `_begin_turn` 锁会话 → 幂等/并发 → insert STREAMING → **commit** → search → `_history_messages` → LLM → COMPLETED。

### 10. 断点

1. `_begin_turn` 幂等分支。  
2. `history_cutoff = original.id`。  
3. `history_window` 的 `before_id`。  
4. `active_streaming` 40970。

复现重生成：先两轮问答，再 regenerate 第一轮助手。

### 11. SQL

```sql
SELECT id, role, status, left(content,40), client_request_id, regenerate_of_message_id
FROM messages
WHERE tenant_id = :t AND conversation_id = :c
ORDER BY id;
```

重生成新助手的 `regenerate_of_message_id` 应指向旧助手；Prompt 侧不应出现 `id >= 旧助手` 的 COMPLETED。

### 12. 验证

`tests/test_v16_chat_session.py` 7 个：cutoff、幂等回放、冲突、活跃 STREAMING、过期收敛、regenerate cutoff、相同问句多轮。  
Knowledge 全量 pytest 160 passed。多标签真浏览器 **UNVERIFIED**。

### 13. 不足

无 Query Rewrite。无跨服务记忆。`client_request_id` 可空则无幂等。召回调优保持无状态是有意的。

### 14. 面试

**30 秒：** 历史在 SQL 用 cutoff 限制；重生成看不到未来；幂等键+行锁管并发；评测不接会话。

追问：为什么 LIMIT 在库内不在内存？STREAMING 120s 阈值怎么来的？（源码写死 120，不是配置项。）

---

## 40 余个修改文件怎么读

提交 `56f4223` 共 **42** 个文件。下面按学习优先级。未列入「必读」的，顺着调用链碰到再看即可。

| 文件 | 主题 | 修改原因 | 优先级 |
|---|---|---|---|
| `services/copilot/app/execution/context.py` | 1 | 新增交接契约 | **必读** |
| `services/copilot/app/execution/reload.py` | 1,2 | 后台按 ID 重载 Skill | **必读** |
| `services/copilot/app/services/chat_run.py` | 1–6 | Hub/Lease/心跳/订阅/执行 | **必读** |
| `services/copilot/app/api/v1/chat.py` | 1,3 | 预检后 capture、启动后台 | **必读** |
| `services/copilot/app/services/persistent_chat.py` | 2,3,6,7 | 占位、无 Run 完成、历史、events | **必读** |
| `services/copilot/app/services/history_context.py` | 7 | 历史观察/失权裁剪 | **必读** |
| `services/copilot/app/api/v1/conversations.py` | 5,6 | events 路由、cancel | **必读** |
| `services/copilot/app/services/chat_reconcile.py` | 3,4 | 预检存活、终态收敛 | **必读** |
| `services/knowledge/app/services/chat.py` | 8 | cutoff/幂等/锁 | **必读** |
| `services/knowledge/app/repositories/rag.py` | 8 | 有界历史 SQL | **必读** |
| `apps/copilot/src/pages/CopilotPage.tsx` | 5 | F5 恢复 after | **必读** |
| `apps/copilot/src/lib/chatMessages.ts` | 5 | `restoreSubscribeAfter` | **必读** |
| `services/copilot/app/skills/loader.py` | 1,2 | `load_fixed_version` | 选读 |
| `services/copilot/app/repositories/conversations.py` | 2,4,5 | 快照、心跳 fencing | 选读 |
| `services/copilot/app/models/conversation.py` | 2,5,6 | snapshot、retry FK | 选读 |
| `services/copilot/app/models/ecosystem.py` | 2 | 复合归属 FK | 选读 |
| `services/copilot/app/intent/store.py` | 7 | 保护售后 origin_task | 选读 |
| `services/copilot/app/schemas/conversation.py` | 5 | 暴露 snapshot_event_seq | 选读 |
| `services/copilot/app/services/conversations.py` | 5 | 详情带出快照序号 | 选读 |
| `services/knowledge/app/models/rag.py` | 8 | 幂等列 | 选读 |
| `services/knowledge/app/schemas/rag.py` | 8 | ChatAskIn | 选读 |
| `services/knowledge/app/api/v1/conversations.py` | 8 | 把 client_request_id 传下去 | 选读 |
| `apps/copilot/src/App.tsx` | 5 | `/chat/:conversationId` | 选读 |
| `apps/copilot/src/components/Sidebar.tsx` | 5 | 点会话改 URL | 选读 |
| `apps/knowledge/src/pages/ChatPage.tsx` | 8 | 发送幂等 id | 选读 |
| `apps/copilot/src/api/chat.ts` | 5,6 | 既有 stream/subscribe，本次未在 42 文件核心扩写 | 选读（调用链） |
| `services/copilot/alembic/versions/20261210_0020_*.py` | 2,5 | 约束+快照列 | 选读 |
| `services/knowledge/alembic/versions/20261210_0013_*.py` | 8 | 幂等列 | 选读 |
| `services/copilot/tests/test_v16_execution_reliability.py` | 1–5,7 | V16 回归 | 选读 |
| `services/knowledge/tests/test_v16_chat_session.py` | 8 | V16 回归 | 选读 |
| `apps/copilot/src/lib/chatMessages.test.ts` | 5 | 游标单测 | 选读 |
| `docs/copilot/v16-execution-reliability.md` | 全部 | 实现说明 | 选读 |
| `docs/copilot/questions/0012-*.md` | 全部 | 问题记录 | 选读 |
| `docs/architecture/agent-memory-and-context-management.md` | 全部 | 第 22 节对照；1–21 是审查原文 | 选读（先 22） |
| `services/copilot/app/execution/__init__.py` | 1 | 导出 | 暂不需要 |
| `apps/copilot/src/types.ts` | 5 | 加字段 | 暂不需要 |
| `apps/copilot/src/pages/InsightCenterPage.tsx` | 5 | 跳转带 `/chat/id` | 暂不需要 |
| `packages/shared/src/tenant/micro-route.ts` | 兼容 | 切租户丢掉 `/chat/:id` | 暂不需要 |
| `packages/shared/src/tenant/micro-route.test.ts` | 兼容 | 同上 | 暂不需要 |
| `apps/shell/src/micro/reset-tenant-routes.test.ts` | 兼容 | 同上 | 暂不需要 |
| `packages/shared/src/types/knowledge.ts` | 8 | 类型加字段 | 暂不需要 |
| `services/knowledge/app/evaluation/prompt.py` | 8 | 去掉同文折叠 | 暂不需要（除非学 Prompt） |
| `docs/copilot/questions/README.md` | 文档 | 索引 | 暂不需要 |

必读但**不在这 42 个文件里**（旧代码，V16 依赖）：

- `graph/workflow.py` `AgentRuntime`
- `graph/multi_agent.py` 替换 user 为 `effective_task`
- `skills/chat.py` `ChatSkillSession`
- `core/config.py` 租约/心跳/debug
- `models/agent_trace.py` `AgentRun`

---

## 实现 vs 规划：不要讲错

| 听起来像做了 | 实际 |
|---|---|
| 业务 Task / TaskResolver | **未实施**，V17 |
| Context Envelope、Query Rewrite、tokenizer | **未实施**，V18 |
| 长期记忆、Memory 微服务 | **未实施** |
| 普通 Chat 接 PostgresSaver | **未实施**；Saver 仍给工作流 |
| Redis 缓存聊天正文 | **未实施**；Redis 只做 lease/事件/取消 |
| `MessageStatus.PREPARING` | **不存在**；只有 `ChatLiveRun.phase` |
| Lease = 分布式锁 | **不是**；是 TTL 存活证明 |
| `run_id` = AgentRun.id | **不是**；SSE `run_id` = 助手 `message_id` |
| 50 条全新 V16 测试全绿生产 | 专用约 17 条 + 复用旧测试；Postgres 集成常 skip |
| `docs/versions/v16.md` | 腾讯云部署，**不是**这次执行可靠性 |

`intent_v15_mode` 默认仍 **DISABLED**。售后 origin 保护在 ENABLED 时的真路径 **未验证**。

---

## 环境阻塞（学习时心里有数）

- 未在本文写作时执行 `alembic upgrade`；本地库没有 0020/0013 则看不到新列。
- Copilot Postgres 集成测试无隔离 `_test` 库会 skip。
- 多 Worker、真断点超时、浏览器 F5、真实失权 Knowledge：**UNVERIFIED**。
- 调试 `_execute` 会暂停心跳：开发靠 Hub，不要据此认为生产也永不超时。

只读 SQL / Redis 即可。不要 FLUSHDB、不要删业务行。

---

## 建议提交（不执行）

```
docs(copilot): 补充V16执行可靠性源码学习指南
```
