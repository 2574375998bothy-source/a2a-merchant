# 回程授权矩阵与回归索引

**每版报价都须车队批准，批准不占车。只有货主对获批的当前版本确认，车队服务才在本地写预订。** [04B 运行与权限](authorization-v1.md)提供 V1 货主本机复核、独立确认凭证与车队预订授权。未启用授权政策时 V1 可询价，不能预订。旧演示沿用原流程。付款始终禁用。D01 已在 `d86bada` 修复。

## 04A 历史核查范围

下列 R、M、S、C、X 条目保留调查时的入口与输入范围。04B 的当前行为和验证以[双端回归](../../test/backhaul-authorization-v1.test.ts)与[货主边界测试](../../clients/shipper/confirmation.test.ts)为准。

核查基线为 `2fe7b3f2141ef5ad2cce6e4d45c4d4d5870f6eec`。范围包括[旧演示](../backhaul.md)、[01 合成场景](../scenarios.md)和[3B 离线模型](economic-model.md)。均限本机模拟。下表用 [CSV 用例编号](authorization-cases.csv)定位证据，每条现有测试均列文件和测试名。

| 标记 | 能据此确认的范围 |
| --- | --- |
| 已测 R | 现行回程或对应模块已实现，已有测试 |
| 补测 R | 本轮在[跨模块回归](../../test/backhaul-authorization-regression.test.ts)新增的现行保护。有些用例同时覆盖多行 |
| 离线 M | 3B 的 Python 计算已测，未接入在线流程 |
| 04 待实现 S、C、X | 货主、车队、双方后续验收项。具体输入和预期只列在 CSV |
| 修复 D | D01 已通过会话只读回归 |

`is_current` 只对 CSV 中的 `scope` 生效。离线测试通过不能证明线上授权已生效。D01 已按修复后的实现更新。两张决策表中的“可改”均要求会话仍有效，改约必须提交完整新条款。

## 从外部入口到预订

1. **询价**　[货主客户端](../../clients/shipper/index.ts)的 `loadShipperScenario` 和 `shipperLimitCents` 在本地核额。`requestQuote` 只以买方身份调用 `POST /a2a/message:send`，用 `GET /a2a/tasks/{id}` 轮询并核对任务、班次、箱数、线路、货物和币种。它只发一次灵活月台、无协助的询价。旧脚本[`demo`、`reviseDock`、`review`](../../test/backhaul-demo.ts)才会依次协商、模拟或交互审批及确认，调用[`localBackhaul` 的 `send`、`review`](../../test/backhaul-client.ts)。
2. **身份和输入**　[`backhaulGateway`、`serverFor`](../../src/access/agent-gateway/index.ts)通过[`authenticate`、`assertRole`](../../src/security-governance/authn-authz/index.ts)和[`backhaulProtocol`](../../src/access/agent-gateway/backhaul.ts)隔开买方 `buyer` 与车队 `merchant`。车队读 `GET /api/tasks`、写 `POST /api/tasks/{id}/review`。买方读 `GET /a2a/tasks` 或详情，发消息时 `messageId` 转为 `requestId`，还可用 `POST /a2a/tasks/{id}:cancel`。买方消息须用 A2A 1.0、`ROLE_USER`、单个数据块、`returnImmediately=true`。公网演示独立分配实例见 [ADR 020](../decisions/v0.2.md#adr-020) 和 R23。
3. **候选**　[协同层 / Task Manager](../../src/coordination/task-manager/backhaul.ts) 实际调用 `BackhaulManager.execute`、`termsOf`、`#quote`、`#assess`。它按角色核动作和字段，续办用[`change`](../../src/coordination/task-manager/inputs.ts)取正整数版本。[`isBackhaulTerms`、`backhaulPlan`、`dockPolicy`、`assessBackhaul`](../../src/execution/capability-engine/backhaul.ts)核班次、调度和价格。[`evaluateCandidates`、`classify`](../../src/execution/capability-engine/evaluation.ts)先排硬冲突，再看是否需改约，最后看是否需审批。候选标识绑定班次、月台、协助、出价、完整报价和约束。任务、版本与期限另验。
4. **发布**　同步用[`proposeBackhaul`](../../src/execution/merchant-agent/backhaul.ts)。异步先存候选集合和作业，由[`backhaulPlanner` 的 `take`、`recheck`、`finish`、`publish`](../../src/coordination/task-manager/backhaul-planner.ts)在领取和回写时核作业归属、版本、状态、会话、时限和全部候选。事务外决策，`resolveBackhaul` 校验选择并生成建议。只在有效候选上回退到规则。顶层 `offer` 是本版送审报价，在 `awaiting_approval` 已公开。[`asTask`](../../src/access/agent-gateway/a2a.ts)把 `planning` 和 `awaiting_approval` 都映射为 `TASK_STATE_WORKING`，须读 `artifacts[0].parts[0].data.status` 区分。
5. **人工决定**　[安全与治理层 / Policy Enforcement](../../src/security-governance/policy-enforcement/index.ts) 的 `availableActions` 与 `assertAction` 共用 `actionsFor`、`withinLimit`。客户端动作列表不授予权限。[执行层 / Human Approver](../../src/execution/human-approver/index.ts) 在回程路径只提供 `reviewNote`，可省略，字符串先限 500 字符再去首尾空白。三个审核动作的状态与理由在 `BackhaulManager.execute` 和 `labels` 中决定。`reviewOutcomes` 由[商品 TaskManager.#change](../../src/coordination/task-manager/index.ts)使用，商品的 `review`、`confirm` 和[同价候选测试](../../test/candidate-lifecycle.test.ts)不能替代回程验证。
6. **确认与预订**　[`MemoryLogs.write`](../../src/resource/memory-logs/index.ts)在[`transaction`](../../src/resource/memory-logs/database.ts)的 `BEGIN IMMEDIATE` 写事务内先查回执。新请求由 `MemoryLogs.task` 查归属，`BackhaulManager.#record` 核有效期和[`SessionRoom.state`](../../src/coordination/session-room/index.ts)，`execute` 比对传入会话、版本、状态和角色金额。批准与首次确认均经 `BackhaulBookings.available`、`assessBackhaul`、`validateBackhaulQuote` 和 `MemoryLogs.matchesSelection`。首次确认还须 `hasApproval` 匹配同任务、同版本、同候选。随后[`BackhaulBookings.book`](../../src/resource/protected-business-resources/backhaul.ts)插入预订，`transition`、`event`、回执及结果读取一起提交，异常回滚。

依据为 [ADR 009](../decisions/v0.2.md#adr-009)、[013](../decisions/v0.2.md#adr-013)、[015–016](../decisions/v0.2.md#adr-015)、[017–019](../decisions/v0.2.md#adr-017) 和 [021](../decisions/v0.2.md#adr-021)。版本号相同、候选相同、总价相同三个条件各自都不足以证明批准有效。

## 货主决策表

| 主体与动作 | 触发与金额口径 | 必查证据、硬冲突 | 谁能批准或执行 | 对外允许的理由、修订和下一步 | 状态与依据 |
| --- | --- | --- | --- | --- | --- |
| 货主本地核额 | 01 载入订单。净回款减采购、额外处理费及最低利润，与批准总预算取小，向下到美分 | 批次、可用量、时点、单侧政策。错配或无效文件报错 | 本方核算，不授予确认权 | 只在本地显示，补资料后重算 | 已测 R26，`shipperLimitCents` |
| 货主询价 `start` | 新任务。可选 `bidCents` 为正整数美分基础费，允许暂不出价 | 买方身份、月台、是否协助，禁止额外预算字段。旧会话须可恢复 | 买方发起，无代批 | 只发本轮公开条件。等待报价，可改或取消，超本地限额仍可询价 | 已测 R01、R02、R23，`requestQuote`、`termsOf` |
| 货主读报价与建议 | `planning` 无本轮报价。发布后对照 `offer.maxCents` | 核班次、货物、当前版和到期时刻。`advice.suggestion` 要求改约，`accept` 仍须审批 | 买方决定是否采纳，不能代替车队审批 | 公开条件与费用，可按建议改约、等待或取消 | 已测 R04、R05，`backhaulView`、`resolveBackhaul` |
| 货主改约 `revise` | 未终结，可在待批、待确认、评估、退改、评估失败、不可用或报价过期时修改 | 当前任务、版本、完整条款。即使两版最高支出相等，旧批准也不继承 | 买方改约，车队按新版重审 | 调整条件重新报价，版本加一。旧审批只作历史 | 已测 R08、R16、R20，补测 R09、R10，`execute`、`#quote` |
| 货主首次确认 `confirm` | 仅 `awaiting_confirmation`。已知最高总额，若有本角色 `maxTotal` 则不能超出 | 归属、会话、当前版本、未到期、车队批准、现有运力与完整候选。任一冲突阻断 | 买方确认。当前没有货主内部审批入口 | 可提示版本过时、状态不符、额度不足、需重询或班次不可用。成功后终结，失败按当前状态改约或退出 | 已测 R12、R13、R15，补测 R14、R19，`assertAction`、`execute` |
| 货主重复确认 | 已成功，同号同参重放或同版本新请求号。无新金额承诺 | 同号异参冲突。新号须同归属和版本，完成态直接返回 | 只读已有结果，不触发二次批准或预订 | 返回原预订，终态不可修订 | 已测 R16、R24，补测 R17，`MemoryLogs.write`、`execute` |
| 货主取消 `cancel` | 有效会话未终结，无金额检查 | 身份、归属、当前版本和允许状态，撤回旧规划 | 买方，无审批 | 取消询价，终态不可改，另开新任务 | 已测 R08，`execute`。会话到期另见 D01 |
| 货主在会话到期后操作 | 会话满 24 小时，金额无关 | 会话到期或关闭后只读 | 不应有新写权限 | 应隐藏所有动作，只读历史，新询价另建会话 | 已修复 D01，`#record`、`backhaulView`、`execute` |
| 货主企业核准、自主确认与人工决定 | 3B 逐版查经济线、预算 B、`mayConfirm` 与确认额度 U | 需有效履约、经营及授权证据。硬冲突不可豁免，未知待补 | 货主本方有权人待定，车队无权代批 | 本侧保留依据，仅公开改约、待核或退出。变更后重算 | 离线 M01–M05、M07，04 待实现 S01–S13，`shipper`、`decide` |
| 货主付款 | 询价、批准、确认或预订均不触发付款 | `S22.auto` 和付款审批角色只属于付款。模拟禁付 | 无支付执行人或协议动作 | 不发支付命令，改约也不产生支付权 | 离线 M02，04 隔离回归待补 X02，`authorization`、`execute` |

## 车队决策表

| 主体与动作 | 触发与金额口径 | 必查证据、硬冲突 | 谁能批准或执行 | 对外允许的理由、修订和下一步 | 状态与依据 |
| --- | --- | --- | --- | --- | --- |
| 车队核班次、生成候选 | 每次 `start` 或 `revise`，基础费按现行底价及月台让价限制回报 | 班次被占或调度未核实，无可审批候选。出价太低可还价 | 能力引擎核算，人工不能强行批准无效候选 | 班次已有预订或调度尚未核实，`unavailable` 可改或取消。`escalate` 仅提示核实 | 已测 R03、R22，`assessBackhaul`、`backhaulPlan` |
| 车队发布本版报价 | 当前条款唯一 `approval` 候选，最高总额为基础费、协助费、等候封顶之和 | 同一报价的完整条件和候选标识。异步还核领取权、期限和全体候选，旧版本不能回写 | 服务发布，选择器无批准权 | 公布 `offer`、到期时间、待车队批准。评估失败可改或取消，规则回退仍待批 | 已测 R04、R06、R20、R21，`backhaulPlanner`、`resolveBackhaul` |
| 车队提供附条件建议 | 更强月台承诺，保持协助条件。比较两份最高总额 | 另一个候选仅 `needs_revision`，不得替换本版正式报价 | 车队给建议，须货主提交新版才能送审 | 公开建议条款、费用和需重审的理由。原版可按原条件审 | 已测 R05，`assessBackhaul`、`adviceFor` |
| 车队负责人批准 `approve` | 仅 `awaiting_approval`，按审批人自己的 `maxTotal` 核本版最高总额 | 车队角色、版本、期限、可用班次、重算候选、原报价事件。超额、失效、候选改变均不可放行 | 现行 `merchant`，买方和选择器无权审批 | 本版已批准，等货主确认。仍可改约或取消，未锁车 | 已测 R07、R15、R18、R25、R27，补测 R09、R10，`reviewNote`、`assertAction`、`execute` |
| 车队负责人退改 `request-revision` | 待审批，无批准额度要求 | 车队角色、当前版、有效状态及备注校验。不能据此确认 | `merchant` | 请修改条件，进入 `needs_revision`。买方可改或取消 | 已测 R08，`execute`、`labels` |
| 车队负责人拒批 `reject` | 待审批，无批准额度要求 | 同退改。买方无权调用，拒批不占车 | `merchant` | 拒绝本次运输，`declined` 后不可修订或确认，必要时另开询价 | 已测 R12，补测 R10、R11，`execute`、`backhaulView` |
| 车队服务写模拟预订 | 仅在货主首次成功确认的同一事务内，按原版完整报价 | `matchesSelection`、`hasApproval` 和实时占用。重启仍复核，唯一班次冲突报 `RUN_TAKEN` | 现由确认路径调用 `book`，无独立对外预订动作 | 模拟预订完成，回传预订号、版本、班次。已完成不可改，竞争失败重查运力 | 已测 R13、R18、R22、R24，补测 R17、R19，`BackhaulBookings.book` |
| 车队企业核准与自主报价 | 3B 核经济底价、启用的硬政策、`mayQuote` 和折扣范围 | 车辆、司机、时效、费用覆盖与本方授权。硬冲突不可批，缺证待核 | 本方有权报价人待定，报价许可不含预订权 | 可给出可履约条件、还价或需复核，改约后重算 | 离线 M02、M03、M05–M08，04 待实现 C01–C07，`carrier`、`decide` |

### 容易混淆的旧行为

- **额度**　回程给 `withinLimit` 的总额是安全整数美分 `offer.maxCents`。`approve`、`confirm` 缺总额或超限报 `403 AMOUNT_LIMIT`，状态不符先报 `409 INVALID_STATE`。`Actor.maxTotal` 可选，省略时旧规则不加此项上限。`authenticate` 只给身份和角色，默认网关没有把企业预算、U 或折扣政策注入角色。仍需显式车队批准和货主确认。旧脚本默认用车队身份模拟应答，不能当作生产授权缺失时可自动批准的先例。
- **时间**　[`scenarioSource`](../../src/resource/open-resources/scenario.ts)按历史 `decisionAt` 检查合成来源和 `validFrom ≤ decisionAt < validUntil`。[`createScenarioBackhaul`](../../src/main.ts)在启动时从[`loadCarrierScenario`](../../src/resource/protected-business-resources/scenario.ts)读取车队文件。`operationsVerified` 取线路、载重、温控、排班标志、剩余驾驶时间为正和车辆在提货前可用。没有每次重读私有授权或核完整排班。报价按服务时钟，到期取会话截止与本次报价期限的较早者。旧例 15 分钟，01 用 `quoteValidMinutes`，到点即失效。R19 只在同一内存库上重建管理器并改变核验标志，磁盘重开另见 R15、R24。
- **证据**　`MemoryLogs.event` 为报价、批准、确认记候选标识。`matchesSelection` 看本版最近的报价来源事件，异步用 `planning_finished`。新报价缺失或替换标识报 `REQUOTE_REQUIRED`，缺匹配批准报 `MISSING_APPROVAL`。只有历史快照未记录 `selection`、唯一当前候选与完整条款及费用一致，且对应事件也匹配空标识，才走旧库兼容。`history.review` 仅为回顾。
- **回执**　`MemoryLogs.write` 用角色、主体、动作、请求号定位。参数指纹不同报 `IDEMPOTENCY_CONFLICT`，相同则读当前角色视图，不重新执行。新请求版本过时报 `STALE_VERSION`。`openDatabase` 建立 `bookings.run_id` 和 `task_id` 各自唯一约束，任务与版本共同指向方案，防止一车多订。回执恢复与重新提交不同，R10 和 R17 分别覆盖这两条路径。
- **可见范围**　[`backhaulView`](../../src/coordination/shared-context/index.ts)对买方只给任务状态、公开条款和费用、允许的建议、动作、事件摘要、历史与已落地的预订。建议只在非规划且任务状态和原方案状态一致时出现。`MemoryLogs.events`、`backhaulHistory` 和[`buildBackhaulHistory`](../../src/coordination/shared-context/backhaul.ts)隔离备注，历史最多前 8 轮。`internal`、成本、底价、内部决策和审核备注仅车队可见，候选标识不进任一角色响应。[`auditEntry`](../../src/security-governance/audit/index.ts)区分公开角色与私有主体。禁止把双方底线、备选净利润或贡献、权限额度、原始凭据、私有意见、交集或整份离线结果传入公开消息。新增字段隔离待 X03。

## 3B 的金额与判断顺序

[`evaluate`、`quote`、`decide`](../../data/economics/economic_common.py)和[`shipper`](../../data/economics/shipper_model.py)、[`carrier`](../../data/economics/carrier_model.py)只做单侧试算。[`examples`、`compare`](../../data/economics/verify_economics.py)仅在离线比较相同版本和条件，交集既不选首轮价，也不代表成交。`requiredApprovals` 只列企业交集内每个价格都需其审批的一方。空列表不能证明已授权。见 M01、M07、X01。

| 判断 | 3B 证据与含义 | 边界 |
| --- | --- | --- |
| 能否履约 | 核来源、班次、时间、库存或车况、月台和协助 | 明确不可履约或报价过期为 `infeasible`。私有资料过期或不全先补证 |
| 经济可行 | 货主核封顶利润和最佳可执行备选。车队核相对空返增量和整趟要求 | `economic` 描述本方是否值得做。无试值通常仅能给区间 |
| 企业允许 | 货主再核硬预算 B，车队再核启用的硬底价、市场低端 | 有硬冲突即拒绝当前方案，`forbidden`，人工不能越过。可改条件后重新算 |
| 待补资料 | 必要授权、额度或证据未知且无已知否决条件 | `unknown` 不能当零、允许或必审。缺资料不自动批准 |
| 需要审批 | 企业范围内，明确无自主权或仅超自主额度 | `approval_required` 只表示需本方有权人决定。实际拒批另行处理 |
| Agent 有权执行 | 本方动作许可与额度均有效，其他必要检查通过 | `permitted` 仅限指定动作。车队 `mayQuote` 限报价，货主 `mayConfirm` 限确认。两者均不授权付款 |

保证档试值按美元计，基础费 F = 2400，固定协助费 A = 75，合同等候封顶 W = 75，最高总支出 **2550 美元，即 255000 美分**。实际或预计等候额不替代 W 核权限，也不重复加到最高支出。车队保底收入不含未发生的等候费。货主企业基础费上限 2420，车队企业下限 2400。默认 U = 2500 时，货主自主上限为 `min(2420, U − A − W) = 2350`。

`U` 只取 `confirmLimitUsd`。[公式映射](../../data/economics/formula-map.csv)中 `S22.auto` 对应 01 的 `payment.automaticLimitUsd`，`S22.mayPay` 仍属付款，`payment.approverRole` 不能代替确认审批人。货主加载器 `authorization` 拒绝 `mayAutoPay=true`，3B 的 `payment` 固定为 `disabled`。现行 `execute` 仅接受七种回程动作，`pay` 返回 `INVALID_INPUT`。

本轮用 `examples()` 的保证档，设 `baseUsd="2400"`，在内存中逐项变更货主输入并调用 `shipper`。以下为离线观察，线上角色金额边界另见 R14。

| 输入变化 | 自主基础费上限（美分） | 实际离线结果 | 04 清单 |
| --- | ---: | --- | --- |
| U = 2549.99 | 239999 | `approval_required`，最高支出超一美分 | S01 |
| U = 2550 | 240000 | `permitted`，仅本侧试值和授权满足。将 B 降为 2549.99 或令温控失败后均为 `forbidden` | S02、S08、S09 |
| U 未知 | 未知 | `unknown`，缺 `confirmLimitUsd` | S03 |
| U = 2550，整份私有证据恰到 `validUntil` | 未知 | `unknown`，缺 `currentPrivateEvidence`。尚无独立额度有效期 | S04 |
| 原授权撤销 | 无法表示 | 模型拒收额外撤销字段。`mayConfirm=false` 表示已知无自主权，不能模拟撤销历史 | S05–S07 |

## 04 接入前需要两侧确认的字段

- **02 货主**　以 `loadShipperScenario` 的 `order`、`operations`、`authorization` 和 `limitCents` 为起点。待确定每版库存、温控、截止、月台承诺、费用覆盖和备选可比性，最低利润是硬线还是偏好，预算 B 与 `mayConfirm`、`confirmLimitUsd` 的独立来源、有效期与缺值表示。旧 `limitCents` 不含完整 3B 证据。
- **03 车队**　以 `loadCarrierScenario` 的订单、经营和政策以及 `assessBackhaul` 的可用性检查为起点。待确定司机工时、车辆释放、温控与衔接核验、等候及协助成本归属、其他运单净贡献、硬价和折扣开关、参照价与分档额度，以及 `mayQuote` 和独立预订权限的来源。旧核价仍按市场低端、增量成本加机会成本和增量目标、整趟要求取高，再套月台折扣。3B 用增量目标与替代贡献取高，两套数字不可混用。
- **04 双方分别保存**　需要确定动作范围、授权主体与审批人、业务对象、政策版本、有效期、撤销状态和生效时点怎样关联任务、版本、候选及金额。复用 `assertAction`、`reviewNote`、`MemoryLogs.write`、`matchesSelection`、`hasApproval` 和 `BackhaulBookings.book` 的现行职责。现有 `approve` 事件只证明车队对当版报价作过决定，缺少上述新授权材料。以上均为待定输入，不新增协议字段。

## D01 · 会话过期后只读（已修复）

[ADR 013](../decisions/v0.2.md#adr-013)与[权限手册](../modules/security-governance/policy-enforcement.md)要求会话到期后只读。在修复前的调查基线中，回程任务到第 24 小时时仍显示 `revise`、`cancel`。批准和确认报 `INVALID_STATE`，改约报 `ROOM_EXPIRED`，但新取消请求成功，将状态从 `expired` 改成 `cancelled` 并追加事件。影响是任务记录可被改写，未产生预订。仅报价过期且会话有效时允许修订，见 R09。

修复提交 `d86bada` 已将会话只读标志传给 `backhaulView`，并在 `MemoryLogs.write` 内拒绝已关闭或已过期会话的新写操作。成功回执重放和已完成结果仍可读。[会话测试](../../test/backhaul-room.test.ts)覆盖两种取消入口、关闭、到期和重试。

下段 PowerShell 复现保留原只读断言，修复后应通过。

```powershell
@"
import assert from 'node:assert/strict'
import { createBackhaul } from './src/main.ts'
import { openDatabase } from './src/resource/memory-logs/index.ts'
const db = openDatabase(':memory:', 'backhaul')
let now = 0
const service = createBackhaul(db, {}, () => now)
const buyer = { role: 'buyer', id: 'owner' }
try {
  const { id } = service.execute(buyer, { action: 'start', requestId: 's', dock: 'flexible', driverAssist: false })
  now = 24 * 60 * 60_000
  const task = service.get(buyer, id)
  const errors = {}
  for (const action of ['approve', 'confirm', 'revise', 'cancel']) {
    const actor = action === 'approve' ? { role: 'merchant', id: 'fleet' } : buyer
    const terms = action === 'revise' ? task.terms : {}
    try { service.execute(actor, { action, requestId: action, version: 1, ...terms }, id) }
    catch (e) { errors[action] = e.code }
  }
  const after = service.get(buyer, id)
  console.log(task.status, task.availableActions, errors, after.status, after.events.map(e => e.type), after.booking)
  assert.deepEqual([task.availableActions, after.status, after.events], [[], 'expired', task.events])
} finally { service.stop(); db.close() }
"@ | node --input-type=module
```

## 回归证据范围

- 已有 [HTTP 生命周期](../../test/backhaul.test.ts)、[建议和候选](../../test/backhaul-agent.test.ts)、[异步恢复](../../test/backhaul-planning.test.ts)、[控制台](../../test/backhaul-console.test.ts)、[公网隔离](../../test/backhaul-public.test.ts)、[场景](../../test/backhaul-scenario.test.ts)分别覆盖改价失效、事件绑定、迟到结果、角色视图、跨访问隔离和单侧数据。旧测试已验证同请求号确认重放及拒批后确认失败。
- [本轮新增](../../test/backhaul-authorization-regression.test.ts)只补 R09、R10、R11、R14、R17、R19。独立内存库和受控时钟，实际调用管理器或本机 HTTP。测试结束关闭实例，无真实派车或付款。
- [模型测试](../../data/economics/test_economic_model.py)覆盖 M01–M08。CSV 的 `test_name` 使用 Node 报告的用例名或 Python 方法名。原调查中待接入项留空测试列，原因见 `pending_reason`。
