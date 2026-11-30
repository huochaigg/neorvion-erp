# 0009：任务中断、意图澄清与 Pending 补参的状态边界

原始复现记录：[问题描述](../questions/0009-task-interruption-and-intent-clarification.md)。

## 源码审查与已确认的原因

唯一完整文案“请说明是继续补充之前的参数，还是开始新的查询。”来自 `app/skills/pending.py` 的 `PendingSkillService.resume()`：当前会话 `COLLECTING_INPUT` 行存在，`pending_relation()` 返回 `AMBIGUOUS`，返回 `PendingSkillPrompt`，由 `prepare_chat_skill()`、`_prepare_with_intent()` 接入 Chat。它不是 `IntentUnderstandingService`、Agent Router 或前端翻译生成的文案。前端 `ChatMessage` 将任务状态、历史 `intent_status` 与消息 `content` 分别显示，因此可能在终态旁显示旧澄清。

已确认的缺陷：`pending_relation()` 原先对“分析近期售后情况”返回 `AMBIGUOUS`，因此当前会话如果已有有效 Pending，会错误追问；意图/Skill 预检结束时原先没有重新检查任务是否仍在运行，另一个订阅或修复器已将消息置为 `INTERRUPTED` 后仍可能发布澄清和 `done`。原来的 `complete_without_run()` 虽由 `finish_message()` 的 `RUNNING` 条件保护写入，但调用者没有检查更新行数，仍推送成功事件。旧 `IntentContext` 和 Pending 也可能在预检竞争中保留补参入口。重发路径之前没有显式原 Run 关联，成功的只读 ToolRun 也被一律禁止重发。

**本次事故的唯一事件顺序尚未证实。** 在真正全新的数据库会话中，Pending 查询含 `tenant_id`、`user_id`、`conversation_id`、`COLLECTING_INPUT`，且 Pending 对会话所有者有复合外键；单看源码无法让其他会话的 Pending 直接进入此会话。需要核对实际创建的 conversation_id、是否确为第一条消息、请求与历史 SSE 帧，不能把跨会话读取当成既成事实。

## 修改后的调用链

1. 请求先创建用户消息与 `RUNNING` 助手占位；新任务上下文只保留已完成的用户/助手轮次。
2. 意图理解与 Skill 预检照旧执行；Pending 恢复必须按租户、用户、会话、状态过滤，并核实上次补参提示对应同会话已完成的助手消息。完整新任务替换有效 Pending，过期 Pending 转 `EXPIRED` 而不抢占完整新问题。
3. 预检返回后读取消息权威状态。若不再运行，撤销本次请求留下的 Pending/意图补参状态，仅返回数据库终态快照；不产生补参或澄清事件。正常澄清则以 `RUNNING` 条件更新消息成功后才发送 SSE。Graph `done` 同样先条件更新，成功提交后才发送完成事件。
4. SSE 订阅前核对在线任务和租约；不可恢复时写入 `INTERRUPTED` 并发送终态。前端收到终态后拒绝该执行的迟到帧，终态消息不复用流式补参卡片；等待超过 30 秒仅提示等待，不据此判定服务端死亡。
5. 用户点击重新发送：沿 `retry_of_message_id` 找到最初用户消息，使用原始文本和新的 client_request_id 创建新助手消息，保留直接上一次执行关联，不新增用户气泡。同步前端发送门禁阻止连续点击。后端阻止正在运行的并发 Run；任何未列入内置只读白名单的工具（包括未知 MCP 工具），若有执行记录，必须先核对副作用，安全只读查询可以重发。SSE 断线仍订阅原 message_id，预流式 401 自动刷新后重放同一个请求，两者均不走新的 retry_of 路径。

任务生命周期仍使用 `MessageStatus`，意图结果仍使用 V15 的 `CLEAR / AMBIGUOUS / INSUFFICIENT / UNKNOWN`，Skill Pending 仍使用 `COLLECTING_INPUT / READY / CANCELLED / EXPIRED`；没有新增重复枚举。中断、失败仅改变执行生命周期，不推出意图不明确或缺少参数。

## 文件与验证

- 后端：`app/skills/applicability.py`、`skills/pending.py`、`intent/store.py`、`api/v1/chat.py`、`services/chat_run.py`、`services/persistent_chat.py`、`services/conversations.py`、`repositories/conversations.py`、`models/conversation.py`、`schemas/conversation.py`；迁移 `alembic/versions/20261130_0019_retry_lineage.py`。
- 前端：`pages/CopilotPage.tsx`、`components/ChatMessage.tsx`、`lib/chatMessages.ts`、`lib/runConnection.ts`、`types.ts`；回归测试 `components/ChatMessage.test.tsx`、`lib/chatMessages.test.ts`、`lib/runConnection.test.ts`。
- 后端测试：`tests/test_chat_run_lifecycle.py` 增补首条完整问题、无有效 Pending、过期/有效 Pending、来源无已完成提示、中断轮次上下文、只读重试及写工具未知状态等分支。可运行的同步定向测试 **8 passed**。本机 Windows Python 事件循环初始化阻塞，现有异步测试无法完成，不能声称后端全套通过。
- 前端 `vitest run`：**22 文件 / 78 用例通过**；`tsc --noEmit` 通过。Ruff 检查通过，Alembic revision head 为 `20261130_0019`。定向 ESLint 在 `CopilotPage.tsx` 报既有的 `Date.now()` 纯度和 `handleEvent` 先使用后声明问题，尚未通过全量 lint。

## 必须在真实环境完成的验收

本机 5432 / 6379 / 8013 均无监听，未取得本次事故的数据库记录与 SSE 抓包。请在同一次复现中记录会话创建响应、tenant_id、user_id、conversation_id、client_request_id、request_id、用户/助手 message_id、agent_run_id、Pending 行的 `last_client_request_id/status/expires_at` 与 SSE 帧 `event_id/message_id/status`，比对澄清与中断的先后及所属会话。应用迁移后在 PostgreSQL + Redis + IAM + ERP + Knowledge + 模型联调：首条消息断点恢复、另一个会话有 Pending、有效和过期补参、意图澄清、终态迟到事件/replay、断线续订、401 静默刷新、连续重发以及写操作部分成功后对账。单进程开发断点测试需启用现有 debug execution 配置；生产以实际执行者、Hub/Redis lease 和数据库终态判断，不按浏览器等待时长判死。

写工具 `ToolRun` 记录不一定覆盖所有外部副作用；真实环境应核查 Proposal、审批和 ERP 执行账本的幂等键与对账结果，再开放高风险重发。当前无真实联调证据，不能标记生产验收通过。

## 二轮复现的增量修复：`近期 30days`

这次回复是上一个助手提示后的合法补参，而不是新会话的首条任务。源码链路为：`prepare_chat_skill()` → `PendingSkillService.resume()` → `pending_relation()`。旧判断只把数字或 `SO...` 当成 `order_id` 补充，未根据缺失的 `start_date/end_date` 识别时间范围，因此 `近期 30days` 被归为 `AMBIGUOUS` 并生成那句追问。即使只改关系判断，`SkillInputCollector` 原先只提取 `最近/近 + 数字 + 天`，无法将 `30days` 转换为日期；继续收集时还可能用补参片段覆盖原 `query`。此外，固定版本适用性判断和恢复后的路由分类、资源加载若使用补参片段，会丢失原售后分析任务的语义。

现在仅在当前会话存在有效、已完成提示的 Pending，且缺失日期字段时，将独立的 `近期 30days`、`最近30天` 或明确日期范围识别为补参；含有完整业务指令的“分析库存最近30天”仍按新任务处理。Collector 依据业务时区计算日期、保留原 `query`。Pending 创建时记录 `origin_task`，恢复时从快照、已收集的 query 或同会话原用户消息读取原问题，用原问题复核 Skill 适用性；恢复后的分类和资源加载也使用原问题。原 Prompt 的权限、版本和会话约束仍由原有服务校验。

增量修改：`app/skills/inputs.py`、`app/skills/applicability.py`、`app/skills/pending.py`、`app/skills/chat.py`、`tests/test_chat_run_lifecycle.py`、`tests/test_v14_2_advanced_skills.py`，以及本问题和方案文档。新增补参关系、真实服务恢复分支和日期收集测试。两个测试文件的同步用例 pytest **18 passed，10 个异步用例未运行**，上述文件 Ruff 通过；之前全量验证结论不因此自动更新。尚需在有 PostgreSQL、Redis、ERP、Copilot 和实际 Skill 版本的环境中按这两条消息验收，记录 Pending 行、request_id、message_id、agent_run_id 和 SSE 事件，确认最终执行结果。

再次反馈后，回归测试改为先使用真正的 `SkillInputCollector.collect()` 生成第一轮澄清及 `missing_fields`，再驱动 `PendingSkillService.resume()`；该链路仍通过。日志现增加非敏感字段 `missing_fields`，可与 `pending_id`、`relation`、固定版本号共同核对现场。唯一完整追问文案仍只在 `resume()` 的 `AMBIGUOUS` 分支，且当前源码对上述两个日期字段和原样文本返回 `SUPPLEMENT`。由于本机未运行该服务，当前不能认定实际请求使用了新代码，也不能排除不同 Pending 字段或 SSE 历史重放。先按 `x-request-id` 找服务日志和消息事件，再用同一会话的 Pending 行核对；若日志仍为 `AMBIGUOUS`，比较部署代码与服务启动时间。只有真实会话从提示到执行成功后，才能关闭这项验收。

## 现场证据后的根本修正

会话 33 的 SSE 已排除“前端旧帧拼接”假设：此次请求确实生成了 `inventory-analysis` Pending #11，缺 `sku_code/start_date/end_date`，并返回 `relation=AMBIGUOUS`。与测试使用的假想 `after-sale-analysis` 不同，项目实际库存模板只支持 `analyze_inventory_coverage` 和 `inventory_agent`，必须提供精确 SKU。`SkillSelector` 用名称和描述的词项重叠给“分析近期售后情况”召回库存 Skill；`describe_query()` 对“售后”给出 `entity=None`，原 `assess_skill()` 没有阻止销售任务进入库存 Agent。`SkillInputCollector._question()` 优先询问两个日期，掩盖同时缺少的 SKU，造成用户误以为只缺时间。此时即便支持 `30days`，也不能把售后问题交给库存 Skill。

修正：适用性门禁复用已有 `TaskClassifier` 领域结果，若任务领域与 Skill 的 `allowed_agents` 或已声明的 `domains` 无交集，则拒绝该候选；AUTO 继续回退普通 Agent，明确指定的不适用 Skill 走既有错误分支。收集器在同时缺少 SKU 和日期时列出全部缺失项。已落库的旧库存 Pending 在恢复时由原始用户消息复核领域，不再把日期补充交给库存工具。测试读取仓库内真正的 `inventory-analysis.json`，回放误召回与执行前拒绝；另测试旧 Pending 取消，避免仅用一个假设存在的售后 Skill 证明行为。

现场的 `AMBIGUOUS` 与当前工作树对 `missing_fields=[sku_code,start_date,end_date]` 的 `SUPPLEMENT` 不一致，表明运行代码与工作树至少在此分支不同；尚不能确定是进程未重启、运行不同检出目录还是其他部署方式。需在本地重启实际 8013 服务，先用新会话验证不再创建库存 Pending，再查对应日志和 SSE。原会话 33 的错误 Pending 可由新代码在下一次相关回复时判为不适用并取消；不要把它当作可执行库存任务。此处未取得真实数据库直接查询结果，不能宣称端到端验收完成。

增量验证：`test_chat_run_lifecycle.py` 与 `test_v14_2_advanced_skills.py` 的同步用例 **20 passed**，另有 10 个异步用例未在本 Windows 环境运行；`test_intent_skill_query_matching.py` 的定向同步断言 **19 passed**。相关文件 Ruff 与 `git diff --check` 通过。前端本轮无代码修改，上一轮 78 个前端用例的结果不等于本次真实服务验收。

新会话 34 也创建库存 Pending #12，证实会话 33 的旧 Pending 并非唯一原因。运行实例仍给出旧的“只补日期”提示，随后仍返回 `AMBIGUOUS`；当前工作树分别应拒绝库存 Skill、在直接收集时列出 SKU、在该日期片段上返回 `SUPPLEMENT`。因此下一步是确认监听 8013 的 PID、进程启动时间、启动命令与检出目录，关闭旧调试进程后重启，不应继续用同一个旧实例重复试错。VS Code 的 `Copilot: debug 8013` 配置没有 `--reload`，源码修改不会自动更新已启动的进程；重启后再用新会话记录实际 Skill 选择和 SSE。若进程确实在代码最后修改之后启动，需继续核查是否是其他 Python 环境、目录或容器绑定 8013，而不能先宣称“已经修复”。

已取得进程证据：监听 8013 的 PID `37772` 启动于 **2026-11-29 15:52:21**，早于 2026-11-30 的修复。重复复现的运行版本是旧进程，这解释了代码回放与实际 SSE 不一致。停止该调试进程，确认监听端口释放，重新启动 `Copilot: debug 8013` 后须分别验收新会话首次售后分析、时间补充和会话 34 的旧错误 Pending；目前仍无重启后的 SSE 证据。
