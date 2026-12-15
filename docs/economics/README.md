# Gala 冷链回程车 · 经营研究

**01.5.3B 双方独立模型**　[模型草案与六组验算](economic-model.md) · [公式对照表](../../data/economics/formula-map.csv) · [货主函数](../../data/economics/shipper_model.py) · [车队函数](../../data/economics/carrier_model.py)。仅使用标记为 `synthetic` 的模拟输入，正式业务引擎尚未接入新版模型。

**01.5.3A 参数映射**　从[双方最小输入与缺失处理](model-inputs.md)开始，按研究编号查[逐项用途](../../data/economics/model-inputs.csv)与[派生依赖](../../data/economics/model-nodes.csv)。

**01.5.2 已完成参数核实。** 阅读[研究报告及前期修正](parameter-research.md)、[重复计费检查表](double-counting.md)、[数据缺口与交接](data-gaps.md)和[使用及重建说明](parameter-usage.md)。可直接查[174 项参数](../../data/economics/parameters.csv)、[来源档案](../../data/economics/sources.json)、[参考范围](../../data/economics/parameter-ranges.json)及[质量报告](../../data/economics/quality.json)。

**分级发生变化。** 以下 01.5.1 的字母描述原因素的不同证据。01.5.2 每个参数单独分类，其中 C 为仅压力测试，D 为企业自身输入、政策或其推导值。按因素编号联接两表，不按字母联接。优先级只决定研究次序，缺失的 P0 值仍不能自动使用。

## 01.5.1 · 双方商业利益与经营决策因素

2026-12-15 · 华盛顿州雅基马至加州洛杉矶 · Gala、WA Extra Fancy、88s、Fine · 单提单卸冷藏整车

**货主要买的是能保住净回款并且付得起的履约方案。车队要卖的是能兑现、比其他用车安排更合算且符合整趟要求的运力。** 一个基础费数字不足以决定成交。先查能否履约，再各自比较未成交去向，最后核对全包风险、利润及授权。

本阶段只做研究。基线为本地 `codex/backhaul-simulation-01` 上的 `900bc42a8286b07a940e4451105ab9b8c3bf90f3` 加 01 未提交成果。00 早期核查的 `969e2cf` 已由后续交接基线包含。仅按提交检出会漏掉本次依赖的[场景入口](../scenarios.md)、[实验审计](../../data/decision/experiment.md)和独立客户端。未设新经营参数、决策引擎或协议，未产生实际支付和派车。

## 从这里接手

| 问题 | 阅读入口 | 使用方法 |
|---|---|---|
| 货主为何愿意多付或应退出 | [货主利益与预算](shipper-interests.md) | 查 S01–S22、整批账、从现在起的净值和最坏支出 |
| 车队何时宁愿空返 | [车队利益与核价](carrier-interests.md) | 查 C01–C22、成本覆盖、两个历史情境的门槛复算 |
| 可以用什么换什么 | [双方协商矩阵](negotiation-matrix.md) | 查 N01–N13 的让步成本、硬限制、支持情况及交换检验 |
| 没谈成各自怎么办 | [最佳替代方案 BATNA](batna.md) | 核货主 6 条、车队 5 条路径及不可用证据 |
| 哪个文件已有哪个字段 | [决策因素清单](decision-factors.csv) | 每行一个因素，含中英文名称、单位、影响条件、可见性、可谈内容、去重与研究任务 |

### 先看这两个对照

- **一月**　货主初筛上限为 3,825 美元。车队当前公式的三项门槛中，市场低端 3,000 美元最高。即便基础费看似有空间，仍要查月台权限、最高支付、替代去向和履约，不推定能成交。
- **二月**　货主受已批预算限制，最多 2,900 美元。车队仅整趟门槛已达 3,279.21 美元。按给定输入，即使暂不计任何附加费，仍差 379.21 美元。调低市场参考或反复改同一出价不能消除这个差额。只有真实改变服务成本、经营条件或重新取得相应授权才有重算理由。

以上数值见双方分册的原始文件与演算，仅供离线核对。两端在线都不能看到这张双边对照。两例不能代表市场成交率。所有未标为现状、原始观察或复算的选择规则、影响方向和交换条件，均为本阶段提出的可检验假设。

## 可复用的实现与权限边界

遵循[项目定位](../../PROJECT.md)、[协作约定](../../AGENTS.md)、[架构](../architecture/v0.2.md)、[架构决策](../decisions/v0.2.md)与[回程手册](../backhaul.md)。研究不改变各模块职责。

| 所在位置 | 当前可复用内容 | 仍须独立判断 |
|---|---|---|
| 资源层 / [Open Resources](../modules/resource/open-resources.md) | [日期快照](../../src/resource/open-resources/market.ts)、[共享订单](../../src/resource/open-resources/scenario.ts)、[精确小数](../../src/resource/open-resources/decimal.ts) | 历史观察不能代替实时询价、发票与履约证明 |
| 商家之外的[货主客户端](../../clients/shipper/index.ts) | `loadShipperScenario`、`shipperLimitCents`、`requestQuote`，仅加载本侧文件 | 仍缺条款估值、替代排序及独立确认判断 |
| 资源层 / [受保护业务资源](../modules/resource/protected-business-resources.md) 与[运行时](../../src/main.ts) | `loadCarrierScenario`、`createScenarioBackhaul`，按情境组装合成车队 | 标志和时间余量尚未构成完整排班，风险上限未全部执行 |
| 执行层 / [Capability Engine](../modules/execution/capability-engine.md) 和 [Merchant Agent](../../src/execution/merchant-agent/index.ts) | 核价、可选方案与车队建议 | 经济门槛、市场、授权要分开解释，建议不产生批准 |
| 协同层 / [Task Manager](../modules/coordination/task-manager.md) 与[权限校验](../../src/security-governance/policy-enforcement/index.ts) | 候选、版本、修订、过期、车队审批、货主确认与本地预订，角色可另带金额上限 | 不能把角色上限视为已核企业预算，预订批准不授权付款 |

[现有契约](../../src/contracts.ts)对开始和修订只接受基础费出价、月台档位、司机协助三个回程协商变量。首版沿用它们，公开条件含必要订单信息、报价明细和到期时刻。货主保留批次、购销、预算、资金、其他报价与授权，车队保留位置轨迹、司机、排班、成本、折扣权限和最低收益。仅使用合成企业、现有隔离入口和本地预订。禁止把研究表、双方内部评分、审批凭据或真实记录放进消息。价格在协议和订单中使用安全整数美分，输入保留小数到最终汇总，承受额向下、门槛向上。

## 证据如何阅读

[目录](../../data/decision/catalog.csv)列市场、经营、授权各五组，[质量报告](../../data/decision/quality.json)列范围与缺口。清单中的字母表示同一因素各部分证据，可以并存。例如采购价有公开观察、有合成发票金额，仍没有可验证的真实企业发票。

| 标记 | 含义与证据 | 可以做什么 |
|---|---|---|
| A | 已有真实公开数据。见[五表口径](../../data/decision/README.md)、[USDA 运价及 EIA 柴油来源](../../data/decision/01_market/sources.json)、[产地](../../data/decision/01_market/02_purchase.csv)和[销地](../../data/decision/01_market/03_sale.csv)逐行来源与哈希 | 复原日期、区间、单位和供需背景，不证明本单成交 |
| B | 有公开参考，仍需转换。见[基础数据](../../data/README.md)、[费用参考及来源清单](../../data/decision/01_market/06_cost_references.json)、[车队复算](../../data/research/README.md)、[苹果研究](../../data/research/gala/README.md) | 分清不同年份、车型、品种、站点、计费对象及已含项目，做敏感性对照 |
| C | 企业私有事实或政策。见[经营空模板](../../data/decision/02_operations/inputs.template.json)和[授权空模板](../../data/decision/03_authorization/rules.template.json) | 识别缺口。真实值若存在仅留本企业私有环境，模板空值既非零也非获批 |
| D | 合成设定。[一月订单](../../data/scenarios/gala-jan/order.json)、[二月订单](../../data/scenarios/gala-feb/order.json)及各自的单侧经营、授权文件 | 验证流程、边界和结果变化。无法由公开行情反推出企业的利润、预算、折扣、授信或偏好 |
| E | 缺少适用于本单的可靠依据，详见 CSV 的 `research_required` | 如真实降级分布、等待超时分布、实际可替代人工和重新配载概率。未补证前仅列情境或请求复核 |

**字段定位**　`existing_source` 以仓库根目录为起点，`#` 后为 CSV 列名或 JSON 点路径，数组下标从 0 起，同文件多字段用 `+` 分隔，多个文件用 ` | ` 分隔。以一月文件作合成字段样例，二月同结构。因数据索引仅指向样例文件，本表不能作为运行时读取清单。缺值行列出最接近的证据，并在 `data_status` 标明缺口。引用模板只表示可定位定义，不授权跨端读取。`owner` 表示哪一方做判断，`visibility` 区分公开参考和实际私有值，`negotiable` 只说明可交换的服务内容。`cost_timing` 说明发生时点或门槛，`quantifiable` 与 `priority_reason` 说明怎么算及为何分期。

### 数据时间和隔离

- **市场参考**　[当期表](../../data/decision/04_agent/market_as_of.csv)严格匹配 `as_of`，采购来源日为前一日，其他来源严格早于决策日且最多 7 天。按 `return_freight_date` 和 `lane=return` 唯一连接[运价](../../data/decision/01_market/01_freight.csv)与[运力](../../data/decision/01_market/05_capacity.csv)。`reference_usd` 优先取主流区间中心，缺主流才取全区间中心。`range_mid_usd` 始终为全区间中心，`low_usd` 是全区间低端。整车多品类现货报价可能含经纪费。[PADD 5 柴油](../../data/decision/01_market/04_diesel_weekly.csv)为每美制加仑周价，运力为有序等级。报告日不保证实际发布时刻。过期和缺项不补值。
- **模拟经营**　只从本侧 `operations.json` 读取。公共订舱条件放在 `order.json`。固定 2026-09-01 [演示](../../test/backhaul-demo.ts)仍用旧快照，动作序列、月台费用和既定损耗分支只用于回归。
- **模拟授权**　只从本侧 `authorization.json` 读取。批准的利润目标、折扣或最高预算不能从样本均值推出。显式模拟零与缺失分开处理。
- **事后对照**　[离线审计](../../data/decision/audit.py)报告 136 行、110 完整、26 缺失，完整且可匹配事后值 108 行。缺销价 25 行、运价及运力各缺 2 行，存在重叠。事后表自身有 110 行。仅按[实验时间划分](../../data/decision/experiment.md)做离线对照，不能用于当轮决定。历史议价事件不训练固定成交脚本。

## 首版取舍

按决策影响、证据可靠性、真实冲突、可验证程度、工程难度及重复计算风险筛选。P0 只要求守住明确约束和可证明的金额边界。没有可靠分布时，先识别缺口和可行性。P1、P2 指深入估值的时间，已知硬条件从开始就要遵守。

| 分期 | 货主 | 车队 | 取舍 |
|---|---|---|---|
| P0 首版必需，30 项 | S01–04、06、09、10、13–15、17、20–22 | C01–04、08–15、19–22 | 能直接改变是否承运、预算、报价或让步的因素。备选查证据和差额，风险查上限，作业查总额，不要求拟合全部概率 |
| P1 提高真实性，12 项 | S05、07、08、11、12、16、18、19 | C05、06、16、17 | 再拆服务成本、现金、库龄及风险。须先取得可核证资料并移除总额重叠 |
| P2 长期扩展，2 项 | 暂无单列 | C07、18 | 细化固定分摊与信用估值，缺少企业分母和回款记录，过早估计容易重复扣款 |

## 01.5.1 提出的研究清单

| 顺序与负责方 | 要取证的问题 | 预期交付和反例 |
|---|---|---|
| 1 货主 | S01–06、17、18 的净额、锁量、等级、残售、保鲜及当地回收口径 | 箱数守恒表和证据等级。检验全锁、部分未售、拒收转卖、可退与不可退采购 |
| 2 货主 | S07–12 的仓单口径、可取消临工、验收截止与回款日 | 费用包含表、按日现金缺口。检验进出库最低费、已含预冷、降级与客户扣款重叠 |
| 3 车队 | C01–07、15、22 的实际增程、负载、冷机机时、去程净收与综合率已含成本 | 分段成本账和互斥的替代口径。检验固定支出不变、冷机延时、整趟与增量结论相反 |
| 4 车队 | C08–13、21 的排班、下一单、现场等待与司机搬托许可 | 脱敏时间线、可行备选和证据有效期。检验有余驾仍迟到、封顶后占车和已失效备选 |
| 5 双方分别研究 | S13–15、19–22 与 C14、16–20 的批准口径、风险分母、折扣基准、索赔和账期 | 独立合成授权说明，标明为何只能模拟。比较相对空返与相对最佳备选的两种利润定义 |
| 6 离线研究 | N01–13 的定价单位、付收差、通知及证据条件，何时产生实际联合节省 | 可复算情境、无交集反例、按时间留出的评估计划。对每个候选范围记录来源、发布日期、适用地区、上下界依据与不可外推项 |

01.5.2 已按上述清单[核实来源与口径](parameter-research.md)，并保留无法核实的缺口。不能用目标成交率、谈判轮数或想象的利润率反向凑数。两端只交付各自可对外的服务条款。不得把本研究的交叉对照表当作双方共享状态。

## 01.5.1 核查结果与复核入口

本次使用 Node.js 24.16.0、Python 3.12.14。模块测试 45/45，跨模块 38/38，回程 52/52。综合检查通过类型检查、6 项架构测试和 151 项测试。各组有重叠，不加总。下列五项 Python 检查全部通过。两笔合成订单按输入单独复算，Marten 三个期间按费用分项、营业利润和非油每英里成本对账。所有验证均针对当前本地版本。

仓库根目录沿用[场景验证](../scenarios.md)中的命令。它们覆盖已有实现和数据一致性，不能验证商业估计真实成立。文档另查相对链接、因素编号、18 列完整性、文件和字段存在性、分期计数与案例演算。未新增运行命令。

```sh
node --test "src/resource/open-resources/*.test.ts" "src/resource/protected-business-resources/*.test.ts" "src/execution/capability-engine/*.test.ts" "src/coordination/task-manager/*.test.ts" "clients/shipper/*.test.ts"
node --test "test/backhaul*.test.ts" test/candidate-lifecycle.test.ts
npm run backhaul:test
npm run check
python data/build.py --check
python data/research/calculate.py --check
python data/research/gala/analyze.py --check
python data/decision/build.py --check
python data/decision/audit.py --check
```
