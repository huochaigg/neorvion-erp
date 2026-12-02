# 0011：Pending 上下文隔离与售后工具能力匹配

## 原始对话（2026-11-30，修复前记录）

> 用户：分析近期售后情况
>
> AI：请补充分析时间范围，例如“最近30天”或明确的开始、结束日期。
>
> 用户：最近30days
>
> AI：请说明是继续补充之前的参数，还是开始新的查询。
>
> 用户：最近30days
>
> AI：之前的参数收集已过期，请说明现在要处理的任务。
>
> 用户：分析近期售后情况
>
> AI：单一 Agent 已完成；简单或单领域请求；耗时 3599 ms；工具 0 · 证据 0 · 模型 1 · 3547 ms。好的，我来分析最近30天的售后情况。随后表示仅具备 `get_after_sale` 单条售后查询能力，无法按时间范围批量查询售后数据。

以上是用户提供的真实页面记录。本次完整对话尚未附对应的 request_id、conversation_id、message_id、Pending 行、Agent Run 与 SSE；不能将先前 0009 的记录直接当成本次证据。

## 四个核心疑问

1. 为什么明确的“最近30days”没有进入有效 Pending 的时间参数补全？
2. Pending 为什么过期：TTL 自然到期，还是解析、状态、时区或重试处理错误？
3. 重新发送完整任务时，为什么回答沿用了已过期任务中的 30 天？参数在 LLM 前注入，还是模型依据历史自行推断？
4. 为什么要求补时间之后，才发现缺少售后集合查询工具？ERP 是否已有能力，Copilot 的工具、Agent、Skill 或策略在哪层缺失？

## 实际现象与预期行为

- 有效时间 Pending 应优先解析当前等待字段，确定性校验时间语义和边界后继续原逻辑任务；关系确实不明时才澄清。滚动 30 天、自然月、自然周必须分别处理。
- 真正到期的 Pending 保留审计并终止补参；完整新任务不得被其抢占，也不得静默继承其参数。明确说“还是按刚才的30天”时，可以重新提取和校验历史参数，但应创建新执行。
- 业务能力和权限应在提示用户补参前判断；缺少售后集合查询能力时应准确说明，不能把无真实数据的正常执行终态说成售后分析已完成。
- 会话历史仍可用于理解；每个参数必须有所属逻辑任务、来源和有效性。SSE 重连、任务重发、过期 Pending 各有独立边界。

## 待验证假设与调查证据

以下均为假设，不是结论：时间解析不支持英文 `days`；Pending 关系判断先于字段解析；TTL 与业务时区不一致；历史中的 30 天进入 Context Builder 或 LLM Prompt；Skill 被误选；ERP 已有列表 API 但未进入 Copilot Tool Registry；Agent 未调用工具却显示生命周期完成。

按同一轮请求核对：8013 PID、启动时间及实际代码版本；tenant/user/conversation/request/message/agent_run/pending ID；Pending `created_at/updated_at/expires_at/status/missing_fields` 及状态转换；SSE 帧；Context、Summary、Graph 输入；ERP 和 Copilot 工具权限及调用日志。先确认进程已加载本次代码，再做真实服务回放。

## 状态

源码修复与本地确定性回放已完成；真实 8013 模型及 PostgreSQL Pending 记录验收待进行。本次执行环境没有监听 8013 的服务，也不能把用户先前的旧进程回包当作本次版本验收。

已从源码确认：歧义文案是 `PendingSkillService.resume` 的 `AMBIGUOUS` 分支；旧版本的 Skill 选错和历史消息直接进入模型是可复现的代码风险；ERP 已有售后列表接口，Copilot 原本仅注册 `get_after_sale`。代码配置的 Skill/Intent Pending TTL 均为 900 秒。完整 0011 运行链上的 Pending 行及模型输入尚未取得，故“那条具体 Pending 何时/因何过期”和“模型当时为何选择 30 天”仍待运行日志核对。

解决方案：[../solutions/0011-pending-context-isolation-and-capability-matching.md](../solutions/0011-pending-context-isolation-and-capability-matching.md)。保留以上原始现象和调查假设供现场验收。
