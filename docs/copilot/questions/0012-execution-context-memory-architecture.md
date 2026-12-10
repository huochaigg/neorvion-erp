# 0012：Agent 执行可靠性与上下文一致性（V16）

- 状态：源码修复，待真实服务验收
- 日期：2026-12-10
- 范围：Copilot 执行上下文交接、Session 边界、Chat 存活、SSE 恢复、历史证据安全、数据库约束、Knowledge 会话正确性
- 关联：[0006](0006-context-memory-management.md)、[0011](0011-pending-context-isolation-and-capability-matching.md)、[审查报告](../../architecture/agent-memory-and-context-management.md)
- 版本文档：[v16-execution-reliability.md](../v16-execution-reliability.md)

本次不实施业务 Task、长期记忆、完整 Token Budget、Query Rewrite。那些留给 V17～V21。

## 1. 为什么会出现这些问题

HTTP 预检和后台执行被拆开以后，两边不再共享同一个 Python 对象图。预检阶段已经确认的售后任务、Skill 白名单、模型预算，如果只活在 HTTP 的 `AgentRuntime` 里，后台重新 `AgentRuntime()` 时就会丢掉。测试环境把原 Runtime 传过去，所以测试看起来是绿的。

SQLAlchemy `AsyncSession` 也一样：HTTP 阶段创建的 `SkillRun` 实例绑定旧 Session。后台只提交新 Session，旧对象上的 `SUCCEEDED` 不会写进数据库。

SSE 路由把装饰器绑在辅助函数上，浏览器订阅的 URL 根本进不了真正的 handler。刷新后前端用服务端 `event_seq` 当客户端游标，答案前缀又没落库，两边对不上。

这些不是“缺一张记忆表”，而是执行边界没有契约。

## 2. 源码复查（2026-12-10）

以当前仓库为准，不把旧报告直接当成仍然存在。

| 编号 | 原问题 | 当前源码状态 | 根因 | 本次处理 |
|---|---|---|---|---|
| R01 | SSE events 路由绑错函数 | **仍存在**。`conversations.py:59` 装饰器在 `_sse_chunk_is_terminal`；`subscribe_conversation_message` 无路由 | FastAPI 把 GET 注册到辅助函数，无 IAM 依赖 | 修复路由并走真实 HTTP 测试 |
| R02 | retry FK ORM/Migration 不一致 | **仍存在**。迁移 `0019` 有 `fk_copilot_messages_retry_tenant`；`Message.retry_of_message_id` 无 FK | Metadata 建库与 Alembic 建库约束不同 | ORM 补声明；增量迁移只补其他缺口 |
| R03 | 历史工具事实污染新任务 | **仍存在**。`_build_history` 整轮恢复 `protocol_data`，无时效标记进入新 Prompt | 历史 tool 结果被当成当前事实 | 程序层标记历史观察，要求重新查询实时事实 |
| R04 | SSE 游标与答案前缀不一致 | **仍存在**。详情 `last_event_seq` 来自 `AgentRun.event_seq`；`message.content` 只在 done 写入；前端 F5 用服务端水位当 `after` | 服务端产生水位 ≠ 客户端已应用游标；运行中正文未快照 | 区分两类游标；周期性内容快照 |
| R05 | 预检被当成孤儿 | **仍存在**。`prepare` 先写 RUNNING 助手；AgentRun 在 `events()` 才创建；无 Run 时 reconcile 只看年龄，不看 Hub/Lease | HTTP Intent/Skill 预检窗口没有存活证据 | 预检即登记 Hub + Lease；无 Run 也先查租约 |
| R06 | 多 Worker 无 Token 时失活 | **仍存在**。心跳挂在 Graph 事件循环上；跨进程只认 Redis 租约 | 模型长时间不出 token 则不续租 | 独立心跳协程；心跳失败即视为失去所有权 |
| R07 | 历史证据 Prompt 未重验 | **仍存在**。详情展示会重验 Knowledge 摘录；`_build_history` 仍把旧 assistant/tool 正文喂给模型 | 展示鉴权 ≠ 模型再使用鉴权 | 按 turn 裁剪失权材料；保留 tool 成对协议 |
| R08 | Knowledge 重生成读到未来消息 | **仍存在**。`_history_messages` 只 `exclude_id=assistant`，无 `history_cutoff` | 重生成旧回答时后续 COMPLETED 仍进入窗口 | `before_id` 截止 |
| R09 | Knowledge 并发与幂等不足 | **仍存在**。无 `client_request_id`，无会话行锁，历史在检索后读取 | 前端 loading 不能代替服务端约束 | 幂等键 + 会话短事务锁 + 有界历史 |
| R10 | 复合关联约束缺口 | **仍存在**。ToolRun/Evidence 会话与消息是两条独立 FK；Pending 的 skill_id 与 skill_version_id 无联合约束 | 两个 FK 不能推出同会话/同 Skill | 增量复合 FK；脏数据只审计不擅自删除 |
| R11 | Token 预算非硬上限 | 机制限制仍在。V16 只处理会拆 turn 或撑爆请求的边界 | 估算裁剪，无真实 tokenizer | 保持完整 turn；完整 Budget 留给 V18 |
| R12 | 售后与 V15 抢同一 IntentContext | **仍存在风险**。`save_resolution` 无条件覆盖 `last_resolution` | 单行槽；ENABLED 时会冲掉售后 origin_task | 保护已确认售后快照；不引入 Task 表 |
| R13 | 非测试后台丢失预检 Runtime | **仍存在**。`bound_runtime=runtime if settings.is_test else None`；`_execute` 重建 Runtime 后只 `apply_resolution_to_runtime` | 测试掩盖生产路径 | 统一 PreparedExecutionContext；测试也走重建 |
| R14 | SkillRun/Plan 跨 Session 不落库 | **仍存在**。`ChatSkillSession.db/row` 来自 HTTP Session；`complete(commit=False)` 后只提交后台 Session | ORM 实例不能跨 Session 更新 | 后台按 ID 重新加载再写终态 |

未实施、明确留给后续版本：

- V17：业务 Task、TaskResolver、结构化短期记忆
- V18：Context Envelope、Query Rewrite、历史摘要、完整 Token Budget、Context Snapshot 表
- V19～V21：长期记忆与跨服务共享记忆

## 3. 本次修复范围

1. 可序列化的执行交接契约，后台独立 Session 重建 Runtime。
2. SkillRun / Plan 终态跟助手消息收敛。
3. 预检存活证据、独立心跳、旧 Worker fencing。
4. 修复 SSE 实际路由；客户端游标；F5 会话定位；运行中答案快照。
5. 历史工具结果不得作为当前事实；失权 Knowledge 不进入当前 Prompt。
6. ORM 与迁移约束对齐；复合归属约束。
7. Knowledge 有界历史、重生成截止、幂等、同会话单活跃生成。

## 4. 验收场景（对应 V16 测试）

场景一：售后补参后后台必须收到完整 `effective_task`，不能只剩“最近30days”。

场景二：完整新问题不能被旧售后补参抢占。

场景三：AUTO 下金额排名不得误入 `sales-order-review` 并要求 `order_id`。

场景四：Access Token 刷新后自动重放，同一 `client_request_id` 不重复插入。

场景五：F5 后恢复会话；存活则重订阅，完成则显示终态，无法恢复则明确中断。

场景六：开发断点允许同进程 Hub 保活；生产仍按租约超时。恢复后旧协程不得覆盖合法终态。

## 5. 实施结果

源码已按第 3 节范围落地。第 2 节表格是开工时的源码复查，不是修复后的代码。对照与测试见 [v16-execution-reliability.md](../v16-execution-reliability.md)。

真实 PostgreSQL 迁移、浏览器 F5、多 Worker、真实模型/ERP 联调仍待验收。
