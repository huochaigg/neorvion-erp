# 0008 对话处理里的写死短语与关键词裁决

- 状态：待优化
- 日期：2026-11-29
- 范围：`AgentRouter`、`TaskClassifier`、`RulesIntentClassifier`、`describe_query`、`SkillSelector`、`pending_relation`、`ContextResolver`、`SkillInputCollector`、Chat 入口取消口令
- 性质：源码盘点，本次不改代码
- 关联：[0002 取消口令过严](0002-pending-cancel-too-strict.md)、[0003 意图理解优化清单](0003-intent-understanding-improvements.md)（I-09 / I-16）

触发点是 `AgentRouter.route` 里对「无法出库」的单独分支。结论先说清楚：**这处写死不合理。** 它不是领域词表回退，而是在通用路由器里为一个业务故事指定固定 Agent 组合。对话链上还有一批同类写法，分成「单句特例」「多份词表」「对话动作口令」「槽位字段名」四类，后面优化时按这个顺序拆。

---

## 1. 「无法出库」在做什么

```33:38:services/copilot/app/agents/router.py
        if "无法出库" in lowered:
            return AgentRoute(
                "multi",
                ("sales_agent", "inventory_agent", "knowledge_agent"),
                "订单出库跨领域诊断",
            )
```

`AgentRouter` 自己的设计是：没有理解结果时，用 `_domains` / `_workflow_words` / `_complex_words` 做低权限回退；有 `intent_route` 就直接采用，不再猜。上面这个分支插在词表匹配之前，句子里只要出现这四个字，就固定拉起销售、库存、知识三个 Agent，模式为 `multi`，理由写成「订单出库跨领域诊断」。

它和下面这张词表不是一回事：

| 词表 | 作用 |
| --- | --- |
| `_domains` | 「订单 / 出库」只落到 `sales_agent`；「库存」才落到 `inventory_agent`；「制度 / 规则」才落到 `knowledge_agent` |
| `_complex_words` | 「分析 / 为什么 / 原因」加上至少两个领域，才升为 `multi` |
| `_workflow_words` | 「生成采购单」等才升为 `workflow` |

「为什么订单无法出库」按词表只会命中销售域（订单、出库）加「为什么」。领域数是 1，结果应是 `single`。特例把库存和知识库补上了，尽管原句没有这两个领域的词。

### 什么时候会走到

`MultiAgentWorkflow._route` 只有运行时已经带了 `intent_route.agents` 才跳过这段。`intent_route` 仅在 `intent_v15_mode=ENABLED` 且 `apply_resolution_to_runtime` 写过路由计划时存在。默认配置是 `DISABLED`，Chat 主路径会执行这段。

另一条路径更宽：`TaskClassifier.classify` 每次都 `router.route(text)`，**不传** `intent_route`。因此即使 V15 已经给出路由计划，Skill 选择前的任务分类仍会吃到这个特例。三个 Agent 里库存排在 `TaskClassifier` 的 if 链前面，意图会被标成 `INVENTORY_ANALYSIS`，复杂度标成 `MULTI_DOMAIN`。V15 未接管 Skill 选择时，这个分类会继续影响 `SkillSelector` 的跨领域多 Skill 召回。

### 和意图层、评测互相矛盾

| 来源 | 句子 | 期望 |
| --- | --- | --- |
| `AgentRouter` 特例 | 任意含「无法出库」 | `multi`：销售 + 库存 + 知识 |
| `RulesIntentClassifier` | 「订单无法出库怎么处理」含「怎么处理」 | `knowledge.how_to`，单任务教学 |
| `evaluation_catalog` case 081 | 同上 | `GUIDE` / `single` / `knowledge.how_to` |
| `evals/v8_cases.json` `outbound-01` | 「为什么订单 SO-2026001 无法出库」 | `expected_mode=multi` |

V8 那条用例就是这段特例的来历：原句没有库存、知识库字样，词表给不出 `multi`，于是用四个字把三个 Agent 写死，用来过评测。V9 目录里的「分析订单出库失败的跨领域原因」并不包含「无法出库」，特例覆盖不到，词表又只会落到销售单 Agent。同一业务故事，换一种说法，三条路径三种结果。

同义说法全部落空，例如「出不了库」「出库失败」「发不出货」「库存够为什么还出不去」。通用组件不该靠补 if 追这些说法。

---

## 2. 为什么不能留在通用路由器里

合理的回退是：词表命中几个领域就报几个领域；凑不齐跨域条件就 `single`；不确定就不发明诊断范围。跨域诊断要由理解层根据任务计划给出 `RoutingPlan`，路由器只消费这个结果。

「无法出库」违反了这三条：

1. **通用组件编码了单个业务剧本。** 出库失败可能是库存、信用、审核、拣货规则或订单状态，不能在路由函数里预定三个 Agent。
2. **绕过了自己的词表。** 词表已经能表达「多领域 + 复杂问句 → multi」。特例是为了在词不够时仍强制 multi。
3. **和后写的意图规则对着干。** 教学句「怎么处理」在规则分类器里应进知识引导；路由器却先把它当成跨域诊断。默认 `DISABLED` 时，用户实际走的是路由器，评测 case 081 走的是意图层。

0003 I-16 已经要求：`AgentRouter` 只做「没有理解结果时的安全单 Agent 回退」。这个分支连单 Agent 回退都不是。

---

## 3. 对话链上的同类写法

下面只收「用户这句话 → 改路由、改意图、改 Pending、改追问」的判断。协议字段、权限码、引用编号校验不算。

### A. 单句 / 单场景特例（和「无法出库」同一类，优先拆）

这些分支不查词表，看到固定说法就改写候选或路由。

| 位置 | 写死内容 | 对话上的效果 |
| --- | --- | --- |
| `agents/router.py` `route` | `"无法出库"` | 固定 `multi` + 三个 Agent |
| `intent/classifiers/rules.py` `_cross_domain_companions` | 「销售下降」；「是不是因为」且同时有库存和销售；「采购单」且「一起 / 和库存」；库存查询再加「销售单 / 接这张 / 接单」 | 无连接词也强行补第二个意图，前两支还会 `cross_replace` 换掉主意图 |
| `intent/classifiers/rules.py` `_classify_part` | 「需要哪些信息」「只要了解」；「多少货」；「涨点价」「改一下售价」「是多少」 | 直接改成教学、库存查询或改价 / 询价，不走后面的领域判断 |
| `skills/classification.py` `TaskClassifier` | 领域含 `SALES` 且句中有「订单 / order」 | 意图写成 `ORDER_REVIEW`。问订单销售也会被标成审查，和 [0001](0001-sku-query-stuck-on-sales-order-review.md) 同一类误判 |
| `skills/applicability.py` `assess_skill` | `skill_key == "sales-order-review"` 再配审查词 | 通用适用性函数里点名一个 Skill |
| `skills/pending.py` `resume` | 缺 `order_id` 且用户只回了数字 | 把原文改写成「订单主键 {数字}」再送去补参 |
| `skills/chat.py` `prepare_chat_skill` | 整句匹配 `SO\d+` 且 Pending 缺订单主键 | 先调 `list_sales_orders` 把订单号换成主键。这是补参能力，但触发条件写在 Chat 准备函数里 |
| `intent/routing.py` `_needs_clarify` / `_mode` | 点名 `product.price_query`、`product.price_change`、`sales.order_query`、`procurement.create_draft` | 这些 key 缺槽就追问；只有创建采购草稿且单任务才 `workflow` |
| `intent/service.py` `_clarification` | 按 `sku_code`、`procurement.create_draft`、`product.*` 换三句固定追问 | 追问文案和意图 key 绑死 |
| `intent/decision.py` `_status` 路径 | 仅 `party.lookup` 即 `AMBIGUOUS`；追问文案写「客户还是员工」 | 人名查询没有别的说法，一律追问这句 |

`_cross_domain_companions` 和「无法出库」是同一手法：评测里有「销售下降是不是因为缺货」「采购单和库存一起看一下」「库存不够还要不要接这张销售单」（case 082 / 085 / 086），就在分类器里为这几句补意图。句子一改，伴随意图就没了。

### B. 多份领域词表（回退可以留一份，现在各判各的）

同一组业务词在对话链上至少抄了五处，口径不完全相同。

| 位置 | 形式 | 和路由器词表的差别 |
| --- | --- | --- |
| `agents/router.py` `_domains` 等 | 销售含「出库」，知识含「流程」，采购含「进货」 | 基准词表，另有「无法出库」特例 |
| `intent/classifiers/rules.py` `_sales` / `_inventory` / `_proc` / `_knowledge` | 正则词表 + 一条从上到下的 if 链 | 知识不含「流程」；销售含「售后」；第一条命中就返回，见 0003 I-09 |
| `intent/query.py` `describe_query` | 「订单」→ `sales_order`，「客户」→ `customer`；金额 / 数量 / 排名 / 趋势各有词 | 只认订单和客户两种实体。库存、采购、商品问句的 `entity` 经常是空 |
| `skills/classification.py` | 复用 `AgentRouter`，再用「订单」把销售收成 `ORDER_REVIEW` | 路由器说销售分析，分类器说订单审查 |
| `skills/selector.py` `_legacy` | 三个内置 Skill 的双正则 | 只在 `SKILL_SELECTOR_MODE=LEGACY` 使用，但是第三套销售 / 库存 / 知识说法 |

词表作为「理解层没结果时的召回」可以保留。问题是现在路由、意图、查询形态、Skill 分类各有一份，改一处不会改另一处。「出库」在路由器里是销售，在「无法出库」特例里又把知识库拉进来；「订单」在规则分类器里多数是 `sales.order_query`，在 `TaskClassifier` 里直接是 `ORDER_REVIEW`。

`RulesIntentClassifier._classify_part` 的顺序本身也是写死裁决：教学 → 短分析（有 SKU 就 `inventory.coverage_analysis`）→ 库存查询 → 畅销 → 订单审查 → 销售汇总 → … → 库存兜底。分数是分支常数（0.55–0.99），不是校准置信度，0003 I-11 已记。这里再强调一句：这条链是对话主分类器，不是注释掉的旧代码。`intent_v15_mode=ENABLED` 且规则快路径通过时，它的候选会直接进入 `DecisionEngine`。

### C. 对话动作口令（取消 / 重开 / 确认）有三套

用户说「取消」时，三处各自判断，集合不一样。0002 记的是 Pending 过严；这里补上「同一类口令被复制」这件事。

| 位置 | 算取消的说法 |
| --- | --- |
| `skills/applicability.py` `pending_relation` | 整句等于「算了 / 取消 / 不用了 / 停止 / 取消刚才的查询 / 取消刚才的订单查询」。带逗号的「算了，…」「不用了，…」改判 `NEW_TASK` |
| `intent/integration.py` `_is_cancel` | 上一行那组，外加 `startswith("取消本次")` |
| `intent/classifiers/rules.py` `_is_cancel` | 整句匹配「取消 / 算了 / 不用了 / 停止」，允许句尾标点。不含「取消刚才的查询」 |
| `skills/inputs.py` `SkillInputCollector._cancel` | 再加英文 `cancel` |

重开也不统一：规则分类器认「重新开始」「换一个任务」；Pending 关系函数不认这两句，带「查询 / 查一下 / 哪个 / 多少」才当新任务。

确认和指代同样复制了一遍：

- `ContextResolver`：`_ANAPHORA`、`_DO_IT`（按刚才说的办 / 就这么办 / 直接执行）、`_SHORT`（分析一下 / 再看看 / 继续 / 好的 / 嗯）
- `RulesIntentClassifier`：`_anaphora`、`_confirm_write`、`_short_analyze`，词和上面接近但不相同

短句「分析一下」在上下文层表示依赖上文，在规则层有 SKU 就变成库存覆盖分析。两处都要改，才算改了一种说法。

### D. 补参抽取把业务字段名写进通用收集器

`SkillInputCollector._extract` 按参数名分支：`sku` / `sku_code`、`start_date` / `end_date`、`query`、`knowledge_base_ids`、`warehouse_id` / `order_id` / `product_id` / `supplier_id`、`top_k`。不认识的字段名返回空，必填项就一直追问。

这和路由特例不完全一样：抽取器本来就该认格式（SKU 编码、日期、主键标签）。不合理的是标签和「最近 N 天」「知识库 ID」写在收集器里，Schema 只提供字段名，不提供「用户会怎么说」。新 Skill 增加 `shipment_id` 这类必填项时，收集器静默抽不到，Pending 会反复要这个字段。`rules.py` `_slots` 又独立抽了一套 SKU、订单号、「昨天」「最近七天」、供应商、仓库、采购数量，和收集器不是同一套正则。

---

## 4. 后续优化（本次不做）

按依赖从外向里，避免先拆词表、特例还在。

1. **删掉 `AgentRouter` 的「无法出库」分支。** 无 `intent_route` 时只走现有词表；领域不够就 `single`，不补 Agent。V8 `outbound-01` 改为意图用例，或明确接受降级为单销售 Agent，不再用四个字维持 `multi`。
2. **`TaskClassifier` 在已有 `RoutingPlan` 时不再裸调 `AgentRouter`。** 分类最多留作 trace。否则删掉特例之后，Skill 选择仍会按旧路由改复杂度。对应 0003 I-16。
3. **跨域出库诊断放到意图目录和评测，不放到路由器。** 「无法出库 / 出库失败 / 出不了库」若要多 Agent，由 `RoutingPlanner` 按任务计划给出 agents。教学句「怎么处理」保持 `knowledge.how_to` + `single`，和 case 081 一致。
4. **`_cross_domain_companions` 和 `_classify_part` 里的单句 if 同样外移。** 规则层只留可复用信号：领域词、查询形态、教学/否定、连接词切句。不为某一道评测题补第二个意图。
5. **领域词只留一份。** 路由回退和规则召回读同一份；`describe_query` 不再用「句中有订单」独占实体类型。`TaskClassifier` 不再把「有订单」收成 `ORDER_REVIEW`。
6. **取消、重开、确认、短指代收成一张对话动作表。** `pending_relation`、`_is_cancel`、`SkillInputCollector.cancelled`、`ContextResolver` 都调用它。扩展说法只改这一处。细节仍以 0002 的行为为准。
7. **槽位说法跟着 Intent / Skill Schema，不跟着收集器字段名。** 收集器保留编码、日期、数字这类格式；「订单主键」「知识库 ID」这类标签由字段声明提供。

### 验收（优化时用，现在不跑改动）

- 删除特例后，「为什么订单 SO-2026001 无法出库」在默认 `DISABLED` 下不再出现 `agents=["sales_agent","inventory_agent","knowledge_agent"]`。
- 「订单无法出库怎么处理」在规则分类下仍是 `knowledge.how_to`，不被路由器改成跨域诊断。
- 「出库失败」「发不出货」与「无法出库」走同一条理解路径，不依赖这四个字是否出现。
- 「查一下这个订单的销售情况」不被 `TaskClassifier` 标成 `ORDER_REVIEW`。
- 「取消刚才的查询」在 Pending、意图存储、规则分类三处结论一致。

---

## 5. 不在本文范围

- `SkillSelector._recall` 的中文二字重叠：它给候选打分，不直接指定 Agent。词项召回弱是另一件事。
- `workflow.py` 对排名证据、引用编号的回答改写：那是执行后的事实校验，不是用用户句子选路。
- 工具 Schema、IAM、内容类型判断里的字符串比较。
