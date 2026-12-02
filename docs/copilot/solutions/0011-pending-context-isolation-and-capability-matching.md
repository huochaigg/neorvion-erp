# 0011：Pending 上下文隔离与售后工具能力匹配

关联原始记录：[0011 问题](../questions/0011-pending-context-isolation-and-capability-matching.md)。本页保留“源码证据”“用户提供的运行现象”和“尚待真实服务核对”三个层次；不能把单元回放视为已验证用户的那次 Run。

## 一、四个问题的证据及根因

| 问题 | 源码及可核验证据 | 结论与边界 |
| --- | --- | --- |
| `最近30days` 没有补参 | `PendingSkillService.resume` 先经 `pending_relation`，返回 `AMBIGUOUS` 时直接生成“请说明是继续补充……”；仅返回 `SUPPLEMENT` 才执行 `SkillInputCollector.collect`。之前用户提供的 SSE 为 `inventory-analysis`，缺 `sku_code/start_date/end_date`，并由服务端发出 `relation=AMBIGUOUS`。 | 旧运行进程将时间回复送入了关系澄清，未进入字段收集。当前磁盘代码已有 30days 识别及 0009 的适用性约束，不能把旧进程输出当作当前代码结论。本次将时间语义解析复用到关系判断与参数提取，同时为普通售后任务建立同会话 Intent Pending。 |
| Pending 过期 | `skill_pending_ttl_seconds=900`、`intent_pending_ttl_seconds=900`；按 UTC 感知时间生成 `expires_at`，读取时比较 UTC 并将状态置为 `EXPIRED`。 | 配置为 15 分钟；用户给出的早前会话 13:49→15:40 的间隔远超 TTL。0011 的 Pending 行、状态转换记录、具体请求时间未取得，无法断言该行是自然到期或异常提前过期；没有延长 TTL 掩盖问题。 |
| 新任务继承 30 天 | `PersistentChatService._build_history` 把已完成的旧轮次直接加入下一轮 `turn.history`；`MultiAgentWorkflow.stream` 将其送入 Agent 图；旧 `ContextResolver` 也将历史用户实体作为可信实体提取。普通图使用 `builder.compile()`，无每轮复用的 checkpointer。 | 旧“30days”在模型调用**之前**进入历史 prompt；具体那次回答“最近30天”是否模型从历史推断，尚需该 Run 的模型输入和响应确认。新的售后完整任务在服务端仅依据当前消息时间参数决定是否追问，过期 Pending 的时间不会成为当前任务有效 slot；明确引用的时间可在当前消息重新解析。其他历史仍保留。 |
| 先追问后发现没有工具 | ERP `GET /api/v1/after-sales` 原有按申请创建时间、类型、状态分页查询；Copilot Tool Registry 原只有 `get_after_sale`，Sales Agent 也只授权单条工具；实际用户看到工具 0、证据 0。 | 缺口在 Copilot 工具注册和 Agent 可用集合，而不是 ERP 完全没有列表 API。若旧进程误选 `inventory-analysis`，则错误的 Skill 必填参数提前抢占。现先检查集合工具与权限，再建立普通售后分析 Pending；Skill 适用性拒绝无集合查询能力的售后分析 Skill。 |

## 二、修复前完整调用链与定位方法

```mermaid
flowchart TD
    A["用户发送售后分析"] --> B["Chat 建立消息和 Run"]
    B --> C["V15 理解层按配置运行"]
    C --> D["Skill Selector 召回候选"]
    D --> E{"适用性和 Pending"}
    E -->|"误选单条/库存 Skill"| F["收集不相关参数"]
    F --> G["后续回复做关系判断"]
    G -->|"AMBIGUOUS"| H["服务端澄清并发 SSE"]
    E -->|"无 Skill"| I["会话历史进入 Agent"]
    I --> J["没有列表工具可调用"]
    J --> K["模型回复后 Run 正常结束"]
```

先用 SSE 的 `request_id/conversation_id/message_id/pending_id` 锁定触发分支：`skill_input_required.relation=AMBIGUOUS` 与服务端常量文本同时出现，排除了纯前端隐藏/渲染导致的根因。然后从 `PendingSkillService.resume → pending_relation → SkillInputCollector` 回溯缺失字段与固定 SkillVersion；沿 `prepare → _build_history → MultiAgentWorkflow → adapter.stream` 检查时间参数是否在模型调用前出现；逐层核对 ERP API、Tool Registry、Agent、Skill 和 ToolPolicy，不能仅凭模型回复推断工具不存在。最终用同一 Run 的数据库行和模型 trace 对上时间戳。

旧版 `SkillInputCollector` 可识别有限的数值天数或日期，却不能区别“上个月”和滚动一个月，单个日期还可能填充起止两个字段。关系判定若得到 `AMBIGUOUS` 根本不会走收集器，因此单纯扩大正则无法打通链路。当前实现用共享日期解析，同时让无效时间进入字段重问，而不是任务关系澄清。

## 三、会话、任务、Pending 与执行的边界

| 维度 | 存储和用途 | 可以继承什么 |
| --- | --- | --- |
| 会话历史 | 既有消息、引用、对话理解 | 显式引用可重新解析；历史正文不是当前有效参数 |
| 当前逻辑任务 | 本轮原始用户意图、已确认范围与来源 | 有效 Pending 才接受补参，或本轮消息明确提供 |
| Intent/Skill Pending | `COLLECTING`、`READY`、`CANCELLED`、`EXPIRED` 等原有模型 | 租户、用户、会话、到期时间、关联原消息与已完成追问均有效才可恢复 |
| 执行 Run | RUNNING、COMPLETED、FAILED、INTERRUPTED 等生命周期 | 终态不恢复原 Run；重发另建 Run 和审计链 |

任务中断不代表意图歧义；模型正常结束不证明 ERP 售后分析已完成。`ContextResolver` 仅在明确指代时将历史实体纳入结构化上下文；过期或已完成的 Intent 行不作为活跃实体来源。售后时间 Pending 使用既有 `IntentContext`，不创建一套重复状态枚举；原始任务和关联 assistant message ID 留在 `last_resolution` 快照。查询时仍由租户、用户和会话三元组过滤，核对原始用户消息与完成的追问；新的完整任务重置收集字段。

## 四、修复后的调用链及时间口径

```mermaid
flowchart TD
    A["当前用户消息"] --> B{"当前会话有有效 Pending?"}
    B -->|"有且仅补时间"| C["校验原消息和追问"]
    C --> D["解析时间并置 READY"]
    B -->|"过期或新任务"| E["按当前消息识别任务"]
    E --> F["核对 ERP 工具、Agent 和权限"]
    F -->|"不支持"| G["报告能力缺口"]
    F -->|"缺时间"| H["建立 Intent Pending 并追问"]
    F -->|"时间已明确"| I["形成当前任务参数"]
    D --> I
    I --> J["Skill 适用性 / Agent 路由"]
    J --> K["ToolExecutor 和 ERP 再鉴权"]
    K --> L["分页证据与业务目标核验"]
```

日期解析接受 `最近30天`、`最近30days`、`最近 30 days`、`last 30 days`、`近一个月`、`过去四周`、`上个月`、两端 ISO 日期；以 `skill_business_timezone`（默认 Asia/Shanghai）求当天。滚动 30 天含今天向前 29 天；四周按 28 个滚动日；上个月按自然月首尾。`近一个月` 为向前一个日历月的对应日，月末按目标月最后一日截断。无效、倒序、超过 366 天的显式日期不创建有效时间范围。业务查询展开为含时区的当日起始 `00:00:00` 至末日 `23:59:59.999999`，传给 ERP 的 `created_from/created_to`；该字段是**售后申请创建时间**，不能称退款或完成时间。

用户重新发送没有时间范围的完整售后分析时服务端重新追问，不把旧 30 天当 slot。用户明确说“还是按刚才的30天分析售后情况”时，30 天已出现在当前消息，可以重新解析并新建执行；不重开已过期的 Run。新领域任务取消当前售后补参且走新路由。

售后列表复用 ERP 的多租户仓储查询及 `AFTER_SALE_READ` 权限，Copilot 工具与 Sales Agent 注册 `list_after_sales`。安全投影保留币种、请求和批准退款金额；ERP 列表 DTO 补 `currency_code`。返回 `total/page/page_size/has_more` 和 Evidence；最终回答如缺售后列表证据或只查部分页，不得宣称全量完成，并将 Agent/Run 标为既有 `DEGRADED` 语义。普通问答没有强制工具要求。金额需按币种分组；这里未新增退款时间聚合工具，跨币种合计及退款到账统计仍须独立口径。

关键修改文件按调用边界分组：

| 边界 | 文件 |
| --- | --- |
| 问题、入口和追问 | `docs/copilot/questions/0011-pending-context-isolation-and-capability-matching.md`、`docs/copilot/questions/README.md`、`services/copilot/app/api/v1/chat.py`、`services/copilot/app/intent/after_sale.py` |
| 意图与参数来源 | `services/copilot/app/intent/query.py`、`context.py`、`integration.py`、`services/copilot/app/skills/time_range.py`、`inputs.py`、`applicability.py` |
| 工具与结果 | `services/copilot/app/tools/schemas.py`、`registry.py`、`services/copilot/app/agents/registry.py`、`services/copilot/app/graph/workflow.py`、`multi_agent.py`、`services/copilot/app/services/conversations.py` |
| ERP 与验证 | `services/erp/app/schemas/after_sale.py`、`services/erp/app/services/after_sale.py`、`services/erp/tests/test_after_sales.py`、`services/copilot/tests/test_after_sale_context.py`、`test_chat_run_lifecycle.py`、`test_intent_skill_query_matching.py`、`test_persistence.py`、`apps/copilot/src/lib/streamUi.test.ts` |

## 五、验证与剩余验收

| 检查 | 本次结果 | 说明 |
| --- | --- | --- |
| Copilot 后端全量单测 | `252 passed, 16 skipped`；Ruff 通过 | 覆盖首轮追问、同会话补参、过期新任务、能力门禁、Context 历史来源、ERP MockTransport 工具/证据及无工具时的 DEGRADED；MockTransport 不等于在线 ERP |
| ERP 售后 API | `test_after_sales.py`: `12 passed` | 现有 TestClient + 测试数据库，核对币种和申请时间筛选 |
| Copilot 前端全量单测 | `79 passed` | 旧 Run 迟到事件隔离、新 Run 生效、401 静默刷新相关既有测试 |
| Copilot 前端打包 | `npm run build` 通过 | TypeScript 和 Vite 构建 |
| 当前 8013 进程 | 未监听 | 无 PID、启动时间、实际运行版本或自动重载状态可检查；没有把旧进程当作验收 |

**尚未完成的真实环境验收：**启动加载本次代码的 8013 并记录 PID、启动时间、构建版本和重载设置；联动 PostgreSQL、ERP 与模型，在全新会话逐轮抓取 request_id、agent_run_id、message_id、Pending 行及 SSE replay；确认工具调用及多页真实证据；比较旧/新模型输入中 30 天来源；重放断点中断、401 刷新和高风险写任务的审计/幂等行为。ERP `created_at` 当前为不带时区的数据库 `DateTime`，还须核对 MySQL 会话时区与既有数据写入时区，验证带 `+08:00` 的筛选值在生产驱动中的实际落库比较，必要时统一转换或迁移。没有运行这些步骤就不能声称线上问题已经彻底复现并验收。

## 六、同类问题排查与后续工作

按“现象帧 → 请求 ID → Pending 行及状态 → 参数来源 → Skill 能力声明 → Agent 工具定义 → ToolPolicy → ERP 实际 API → Evidence → 前端回放”的顺序定位，先确认服务进程加载的代码版本。不要把历史参数当本轮用户授权，不要把 900 秒 TTL 误认为模型超时，不要把零工具调用的普通问答一律视为失败。旧测试桩原未模拟完成的 Pending 追问及终态核验，本次同步对齐；生产真实数据库、复杂自然语言时间、超大售后数据集的分布式分页以及按处理/退款时间分析需要后续验收和扩展。

## 七、面试回答模板

**30 秒：**“我先用 SSE 的 `pending_id` 和 `relation=AMBIGUOUS` 定位到后端 Pending 关系判断；再查 ERP 明明有售后列表 API，却只给 Copilot 注册了单条查询。会话历史把旧 30 天送到模型前，所以我把参数有效性绑定到本轮任务及同会话有效 Pending，并让售后列表工具先完成能力检查和权限校验。最后用 ERP 接口和 Copilot 回放验证分页证据；旧进程的真实请求仍需新版本联调。”

**2～3 分钟：**“先比对进程版本与 SSE：那句追问是后端 `PendingSkillService.resume` 在 `AMBIGUOUS` 时直接返回，前端只显示消息；由于在 `collect` 之前就终止，单改 days 解析无效。检查 `selection_snapshot` 发现旧 SSE 选的是库存分析 Skill，还要 SKU。查代码确认旧历史由 `_build_history` 送给 Agent；同时 ERP 有按售后申请时间分页的接口，而 Copilot 原本只暴露 `get_after_sale`。我复用现有 `IntentContext` 保存售后逻辑任务与原追问，按租户、用户、会话、TTL 和消息核验补参；日期解析区分滚动期和自然月，过期后的完整消息按新任务处理。补了 `list_after_sales`、币种、证据及全页检查；真实工具执行仍由已有权限治理。确定性测试和 ERP 接口测试通过，但原 0011 Run 的数据库及模型日志尚未取得，不能把假设包装成已证实的单次运行根因。”

**追问：为什么不直接清空历史？** 因为用户仍会明确引用上轮任务；应保留历史供理解，但把可执行参数绑定到有效的任务和 Pending。**为什么不用无限 TTL？** TTL 是会话状态安全边界，延长不能修正错误路由和解析。**工具注册是否等于权限？** 不是，模型可见性、ToolExecutor 与 ERP IAM 各自检查。**工具零次是否一定失败？** 普通问答不一定；要求 ERP 数据分析时，没有真实售后列表证据就不能宣称完成。**为什么旧进程必须核对？** 热重载只影响受监控的开发进程，生产部署需发布新版本与滚动重启；磁盘文件变化本身不会改变已加载的 Python 进程。
