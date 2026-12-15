# 03A · 车队履约与成本证据

**两单都待补。** 按 01 首轮的灵活到仓、无需司机协助检查，`gala-jan` 和 `gala-feb` 都返回 `unknown`。两单均无已证实的冲突，各缺 10 项直接证据。没有足够资料判断能否在休息和下一单约束下完成交付。

[场景说明](../scenarios.md) · [执行层 / Capability Engine](../modules/execution/capability-engine.md) · [实现](../../src/execution/capability-engine/run-readiness.ts) · [测试与投影示例](../../src/execution/capability-engine/run-readiness.test.ts) · [3B 车队账](economic-model.md#3-车队单侧账)

## 两份情境检查结果

时间均为洛杉矶当地时间，表中日期均在 2024 年，偏移为 UTC−08:00。用原订单的决策时点重放，车队资料当日 00:00 生效、23:00 失效。

| 项目 | [gala-jan](../../data/scenarios/gala-jan/order.json) | [gala-feb](../../data/scenarios/gala-feb/order.json) |
| --- | --- | --- |
| 班次 | SEA-YKM-LAX-20240125-gala-jan | SEA-YKM-LAX-20240201-gala-feb |
| 决策、提货、送达 | 01-25 08:00、01-25 13:00、01-27 10:00 | 02-01 08:00、02-01 13:00、02-03 10:00 |
| 箱数与温度 | 1,000 箱，31 °F | 900 箱，31 °F |
| 车队资料 | [经营](../../data/scenarios/gala-jan/carrier/operations.json) / [政策](../../data/scenarios/gala-jan/carrier/authorization.json) | [经营](../../data/scenarios/gala-feb/carrier/operations.json) / [政策](../../data/scenarios/gala-feb/carrier/authorization.json) |
| 司机余驾、余勤、应休息 | 580 分钟、740 分钟、01-25 18:00 | 580 分钟、740 分钟、02-01 18:00 |
| 柴油周报日期及美元/美制加仑 | 01-22，4.504 | 01-29，4.508 |
| 旧冷机小时、去程净收（美元） | 40，5000 | 41.5，3300.001 |
| 履约和 3B 成本口径 | 待补，未提供成本口径 | 待补，未提供成本口径 |

两份资料中，订单、车、司机和班次标识相符。07:00 在 Seattle 观测，车辆从 07:00 可用。决策到 Yakima 提货有 5 小时，提货到 Los Angeles 截止有 45 小时。这是可用的日历时间。没有分段起止时刻，无法求驾驶、值勤和休息分钟，结果不填 `minutes`。不能用 143 英里反推能到，也不能拿 45 小时直接扣余驾或据此认定一定超时。

两单的 `blocked` 均为空，`missing` 如下。无行程输入时，按缺失的必需作业列项，尚不虚构休息、等候或新班次数量。

| 缺项 | 正式 03 要补的事实 |
| --- | --- |
| `deadhead`、`load`、`drive`、`unload` | 空驶、装货、实载、卸货的带时区分段和行驶端点。列明途中等待、休息及重新上班的额度 |
| `next` | 明确无后单，或给后单地点、最晚到场、所需准备与转场。两份政策可提供 60 分钟缓冲，仍缺承诺本身 |
| `grossLb`、`payloadLb` | 含包装和托盘的本批实重、本车可用载重，单位磅。不能用历史单箱重量填入 |
| `minF`、`maxF` | 本车在本批装载条件下可维持的温区上下限 |
| `dock.flexible` | 当前服务档的可执行证据。费表列有该档也不能证明可办。改为预约或保证时单独核该档，选协助时另核司机能力和作业用时 |

## 已有检查与 03A 接口

1. [公开订单加载器](../../src/resource/open-resources/scenario.ts)核对合成来源、班次生成、日期、线路、温度、箱数和时点顺序。[车队加载器](../../src/resource/protected-business-resources/scenario.ts)核对来源有效期、观测不晚于决策、订单与司机班次、车与司机标识、余驾不超过余勤等。布尔字段只能说明有对应声明。
2. [现有装配](../../src/main.ts)合并路线、载重、温控和排班标志，检查余驾为正、释放不晚于提货。[原回程核价](../../src/execution/capability-engine/backhaul.ts)使用可用状态及 `operationsVerified` 筛选，沿用旧底价和报价。以上逻辑均未更改。
3. 03A 只在模块内提供 `checkRunReadiness(facts, terms, plan, decisionAt)` 和 `collectCostEvidence(costs, driverAssist)`。前者只接收 `RunFacts`、`RunTerms`、只读 `RunSegment[]` 和决策时点。后者只整理本方 `CarrierCosts`。正式代码仅引用已有契约及 Open Resources 的时间校验。测试通过车队公开入口取原资料并逐字段投影。未加共享导出、装配、核价、折扣、派车或付款入口。两份结果均留在车队内部。

### 如何读履约结果

- `blocked` 收集已知冲突，`missing` 收集缺证项，各按原因去重。任一冲突即 `infeasible`，仍保留全部缺证项。只有缺证为 `unknown`，二者皆空才为 `feasible`。结论只对这份模拟计划和当前条款有效，不提供法规合规结论。
- 定位要有地点、观测时点、释放时点和快照有效期，按 `validFrom ≤ decisionAt < validUntil` 核对。未来观测、无时区或无效日期不能补证。不另猜定位的最长保鲜时间。出发不得早于决策及车辆释放。各时点按同一瞬间比较。
- 本轮按固定提货时点开始装货，早到要列等待或休息，送达以卸完不晚于截止为准。站点停留继承当前位置。核对空驶、装货、实载、卸货、后续转场顺序及各段起终点。已在同一地点可省空驶或转场。段间重叠或非正时长为冲突，未交代的空档需补证。时间线完整时，`minutes` 汇总所给分段的跨度、值勤、驾驶和休息。
- 空驶、实载、转场都占驾驶和值勤。装卸、等待、准备只占值勤，已选协助要包含在相应作业段。休息只走日历时间。到应休息时点可结束工作，不能越过该时点连续工作。短休不恢复额度。跨当地日或休息覆盖应休息时点后继续工作，要在休息段给出同一司机、同一班次的 `nextShift` 剩余额度和新休息时点。缺证暂停判断新班次，不推演重置。冷机运行小时单独取证。
- `next: 'none'` 表示已确认无后单。省略为未知。有后单则把准备、清洗、转场等列入分段，最后就绪时点加缓冲不得晚于后单要求。只核当前 `dock` 对应能力，保证档不可行不影响预约档。
- 合成边界例从 08:00 到 12:30 共 270 分钟，其中驾驶 180、值勤 255、休息 15。12:30 转场结束，加 30 分钟恰好赶上 13:00。余驾或余勤少一分钟、卸完或带缓冲到场晚一分钟均不可履约。此例只为检查边界。

## 成本证据与正式 03 缺口

`collectCostEvidence` 按下表返回 `inputs` 和 `missing`。金额和耗用值沿用已校验的十进制字符串，显式零保留。负面的可行性或覆盖声明也保留在输入中，相应条件仍未满足。清单只核资料是否提供，不验证金额真实性，不做成本计算。

| 分组 | 两单共有的现有资料 | 仍需提供或分拆 |
| --- | --- | --- |
| `reference` 公开及旧口径对照 | 上表周柴油、市场回程 1250 英里、旧冷机小时、非油综合率 1.854 美元/英里 | 周柴油仅供对照。核发布时间、适用地区、税费和折让，再独立给本车净油价 `netDieselUsdPerUsGallon`。市场里程不能替代本车路线 |
| `empty` 直接空返 | 直返 1135 英里，空车 9.5 英里/美制加仑 | `emptyFeasible` 和 `emptyComparable` 要核实同车、同起点时刻、同截止、等价期末状态。另给净油价、油耗适用范围、空返冷机小时或明确停机、可避免非油支出和等待支出 |
| `loaded` 绕行接单 | 接货空驶 143 英里，空载 9.5、重载 7.9 英里/美制加仑，回程扣项 0 美元 | 本车实载里程、净油价、南下机时、可避免非油支出、等待覆盖和按条款触发的协助支出。核对回程扣项有无已入成本的部分 |
| `cycle` 整趟追加项 | 定位 159 英里、去程重载 1050 英里、上表去程净收 | 以接单路径为基础，加去程完整成本及尚未计入的统一分摊。另核去程机时、空重耗油适用性、净油价、去程非油支出和分摊覆盖。去程净收单列，不能抵作去程成本 |
| `ledger` 3B 输入口径 | 两单均为 `mode=unknown`，缺 `costBasis` | 按下方互斥口径提供一套经核实的数字，按每档实际条件分别取证 |

### 防止重复计算

1. 两单给出冷机 0.8 美制加仑/小时。需要 `fuelCoverage` 说明本车空重效率和冷机油耗适用的车辆、载重与分段。分别填 `emptyReeferHours`、`loadedReeferHours`、`outboundReeferHours`。已确认零机时的路径无需小时油耗。旧 `reeferHours` 曾被去回程共用，不能复制到两段，也不能用行程跨度或余驾替代。
2. 旧 `costExcludingFuelUsdPerMile`、ATRI 行业综合率、Marten 财报代理都不能直接作为可避免成本。按路径拆随选择变化的司机工时、维修、路费、外包等，分别归入 `emptyNonFuelUsd`、`loadedNonFuelUsd`。已承诺且两边相同的折旧、保险、管理等不进差额。核 `outboundNonFuelUsd` 和 `allocationCoverage`，去程已含部分不再分摊。
3. 空返等待单列 `emptyWaitUsd`。接单用 `waitCoverage` 核对实际占用、额外工时和未含冷机小时。已计入接单成本的 `waitBurdenUsd` 只作备查。客户等待封顶、补偿和内部支出分开。没有保证档节约 50 美元的证据，不能从封顶变化推算节省。
4. 协助仅在选中时核实。按 `assistAccounting=net` 单列 `assistCostUsd`，或按 `in_costs` 计入两份成本指标并禁填独立支出。协助收费不能代替支出。
5. 对照 [3B 离线函数](../../data/economics/carrier_model.py)，总额模式 `verified_totals` 要同时给 `deltaUsd` 和 `cycleUsd`。分项模式 `split` 要给 `avoidableEmptyUsd`、`avoidableLoadedUsd`、`outboundCostUsd`、`allocatedOnlyUsd`。部分输入只报该模式缺项，任一总额键与任一分项键并存就拒绝。原始资料清单与模式完整性分开，模式名称不代表已独立认证。

### 正式 03 接入前

1. 调度先补上表履约记录、时效依据、同班次休息和后续承诺，明确每档月台证据与协助作业范围。重新核同一版条款与订单。合成用例不能替原场景填空。
2. 车队经营侧补空返可行性和可比性、耗用适用范围、非油分拆、工时等待与协助覆盖、去程实收和分摊，再选唯一成本口径。无可比空返时暂停相对空返比较，独立保留接单履约结论。旧替代贡献为零也不能证明已经查完所有备选。
3. 后续由有权读取本方资料的装配方做字段投影，并按模块边界另行开放入口。正式 03 仍需核对来源、版本、时效、金额、成本覆盖及备选。当前未接入报价流程，不会改变旧候选或授权。不得把本清单或私有账本发送给对方。

## 复核

在指定工作树根目录用 Node 24.12+ 的 24.x 运行。第一条直接检查新函数、两个原始样例和合成边界。`backhaul:test` 的显式文件列表不含新增测试，只作旧流程回归。`npm run check` 覆盖类型、架构和全量测试。

```sh
node --test src/execution/capability-engine/run-readiness.test.ts
node --test "src/execution/capability-engine/*.test.ts" "src/resource/protected-business-resources/*.test.ts"
node --test test/backhaul-scenario.test.ts
npm run backhaul:test
npm run check
git diff --check
```
