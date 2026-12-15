# 01.5.3A · 第一版经济模型输入映射

2026-12-15。核对基线为本地 `codex/backhaul-simulation-01` 的 `900bc42a8286b07a940e4451105ab9b8c3bf90f3` 及其未提交成果。本页是离线研究约定，仅给出输入、可推导量及可用条件。没有设定最终预算、底价、谈判轮次、让价策略或自动审批。

[逐项映射](../../data/economics/model-inputs.csv) · [补充字段和计算节点](../../data/economics/model-nodes.csv) · [独立检查](../../data/economics/check_model_inputs.py) · [反例测试](../../data/economics/test_model_inputs.py) · [上一阶段使用限制](parameter-usage.md) · [重复计费表](double-counting.md)

**先拿本方凭证，再计算。** 最小可比较情境选用同价整批、锁售覆盖全量、固定提送点、灵活月台、无司机协助、给出等候收费表及封顶，直接空返可行。其他路径和额外费用须查证状态，不能自动假定不存在。这是用来界定最小输入的条件组合，未新设经营数值。只允许合成企业及本地预订。

## 交接结果与读表方法

已从[因素表](decision-factors.csv)、[拆分定义](../../data/economics/catalog.csv)、[参数表](../../data/economics/parameters.csv)、[来源](../../data/economics/sources.json)、[范围](../../data/economics/parameter-ranges.json)和[质量报告](../../data/economics/quality.json)交叉复算。44 个因素、174 个参数、43 条来源及说明记录、125 个 P0 和 15 组查重规则与交接一致。P1 有 43 项，P2 有 6 项。A 至 E 分别为 6、46、12、96、14 项。原表的 D 和 E 数值仍为 `null`。

| 第一版用途 `use_mode` | P0 | P1 | P2 | 如何处理 |
|---|---:|---:|---:|---|
| base | 41 | 1 | 0 | 最小情境需要的单侧事实或有效政策 |
| shared | 3 | 0 | 0 | 只核共享订舱值，不让两端各造一份 |
| derive | 11 | 1 | 0 | 由依赖得到，分支未触发不求值 |
| conditional | 20 | 7 | 0 | 仅触发服务、风险或可执行备选时需要 |
| as_of | 5 | 1 | 0 | 只看当时可得的公开行情 |
| compare | 22 | 21 | 3 | 核对口径后离线对照 |
| stress_only | 8 | 4 | 0 | 仅隔离压力或旧例回归 |
| blocked | 9 | 4 | 1 | 没有可靠依据，禁止填补 |
| deferred | 3 | 4 | 2 | 基准不拆算，已有硬限制仍须守 |
| optional | 1 | 0 | 0 | 目标偏好，不当硬底线 |
| guard | 1 | 0 | 0 | 禁止自动付款的权限检查 |
| post_event | 1 | 0 | 0 | 履约后才可观测，禁止提前计入 |

主表的 `parameter_id` 与上一阶段一一对应。`d_kind` 将 D 分为 62 项事实或经营凭证、22 项政策和 12 项推导结果。`model_role` 说明具体作用，`required_when` 和 `missing_action` 联合使用。`exclusion_group` 继承 X01–X15，不能将同组全部视作互斥。按[检查表](double-counting.md)查同一金额、方向、事件、时段及是否已含。

补充表有 16 个 `public.*` 合同字段、20 个 `input.S.* / input.C.*` 本侧证据节点、9 个 `calc.*` 计算节点。它们不占用研究 ID。`S` 表示货主，`C` 表示车队。`binding` 中 order、market、terms、offer、task 是公开订单、快照、协商条件、报价及任务字段。`shipper/carrier.operations` 或 `.authorization` 按各自文件定位，`.gap` 标记尚未可靠供给、需要另核的单侧信息，不能据此推断 01 已有相同字段。`computed` 无手填入口。`derived_from` 按空格分隔，顺序参与单位和方向校验。空依赖只表示没有计算边。`evidence_gate` 是所需凭据类型，检查器核验映射声明，不签发证据或授权。

## 一笔订单的最小输入

这里列出要由企业提供或确认的事实。已存在的库账、车次、授权及价表可直接引用有效版本，只在缺失或变动时补录。下列计数按字段和证据节点计，不能理解成每单必须人工敲入同样多的数值。

公开部分取[共享订单](../../data/scenarios/gala-jan/order.json)定义的情境、决策时点、线路、规格、箱数、温度、提送时点。`runId` 由日期和情境派生。`S02.request / S10.pickup / S21.required` 与 `public.cartons / public.pickup / public.temperature` 为同值别名。车队直接读公开订单。私有凭据另带 owner、情境、版本、来源、有效期、观测时点、记录或授权标识，时间带时区。01 要求 `validFrom ≤ decisionAt < validUntil`，洛杉矶当地日等于 `asOf`。后续行动还要复核当前报价及授权有效期。

### 货主只从本企业取得

| 谁提供 | 最小字段 | 单位和边界 |
|---|---|---|
| 库存、采购 | `input.S.lot`、`S02.stock`、`S02.reserved`、`S02.bad`、`S02.bought`、`S01.paid` | 批号、箱、美元/箱。同批发票核折让及预冷、打托等已含服务。确认锁定口径不会二次扣本单 |
| 销售和仓库 | `S03.locked`、`S03.net`、`S08.handling`、`S10.deadline` | 锁售箱、可收净美元/批、额外处理总美元/批、客户最晚验收时间。验收截止不能从公开送达时间反推 |
| 风险和备选核实 | `input.S.lossBound`、`input.S.options` | 有依据的收入损失上界百分比和分母、各备选能否履行及证据期限。上界用于筛查，不能伪作预计损失 |
| 复用批准政策 | `S13.minProfit`、`S14.budget`、`S20.maxLoss`、`S20.maxOpen`、`S20.maxExtra` | 最低美元/批、最高美元/单、收入损失百分比、未锁箱数、附加费最高美元/单。门槛不入费用账 |

共 9 个字典经营事实、3 个补充证据节点、5 项政策。另有 `S22.mayPay` 权限保护，模拟必须禁付。`S13.target` 只作偏好。`S22.auto` 不参加核价。01 加载器仍要求其原有付款字段和角色，不能删改原文件结构。

### 车队只从本企业取得

| 谁提供 | 最小字段 | 单位和边界 |
|---|---|---|
| 调度与车辆 | `input.C.vehicle`、`input.C.location`、`input.C.driver`、`C10.release`、`C10.seen`、`C11.drive`、`C11.duty`、`C11.rest` | 车、位置、司机及观测时间、可释放时刻、剩余驾驶和值勤分钟、应休息时点。与当前班次绑定 |
| 履约核验 | `C02.eta`、`C21.capacity`、`input.C.gross`、`input.C.dispatch`、`input.C.waitBound`、`input.C.options` | 分段分钟、可用载重与实装磅数、温控及排班证据、无偿等待分钟上界、空返和其他备选的可行证据。无后单也需确认 |
| 调度里程和冷机 | `C01.direct`、`C02.deadhead`、`C02.routed`、`input.C.positioning`、`input.C.outMiles`、`C04.hours`、`input.C.outHours` | 直返、接货、实载、去程定位与去程载货英里，南下与北上实际计划机时分开计 |
| 油料和经营账 | `C03.emptyMpg`、`C03.loadedMpg`、`C03.netDiesel`、`input.C.gph`、`C15.company`、`C15.outbound`、`C22.deductions` | 空重载英里/美制加仑、净美元/美制加仑、冷机美制加仑/小时、非油美元/英里、去程净收与回程扣项美元/趟。明确费用覆盖和已扣项 |
| 复用批准政策 | `C02.maxDead`、`C08.maxUnpaid`、`C19.cycle`、`C19.increment`、`C20.reference`、`C20.discount`、`C20.ttl` | 空驶英里、无偿等待分钟、整趟和增量收益、批准基准及分档折扣、有效分钟。基准来源单独指定 |
| 复用等候表 | `C08.quoteFree`、`C08.quoteStep`、`C08.quotePrice`、`C08.quoteCap` | 免费分钟、每步分钟、美元/步、本档美元/单上限，只有当前报价结果可见 |

共 17 个字典经营事实、11 个补充证据节点、11 项政策或价表字段。`carrier_declared_fuel` 要求模拟车队逐项声明假设的值、单位、`synthetic=true`、来源与理由、车型及载重范围、有效期和适用分段。两项效率必须为正。即使碰巧等于旧例数字也须有独立依据。不得把 C03.light、C03.heavy 或第三方典型冷机油耗自动移入基准。没有这些声明时暂停核价。

### 特定情境才需要的输入

- **未锁销售**　数量大于零时先查 `S20.maxOpen`，再核 `input.S.openPrice` 的渠道、可兑现量和净价。没有买盘或收入下界时暂停。已全锁的货不要求填一个假售价值。
- **月台、协助与等待**　预约或保证需 `S09.dock` 和仓方证明。选中协助才需要 `C09.work / cost / quoteAssist`，主张免临工时再核 `S09.avoided`。确有等待支出另核 `C08.actual` 与可验证的暴露时段，额外机时用 `input.C.extraHours`。不能用免时或封顶倒推实际等待。启用外包才核 `C09.lumper`。
- **替代路径**　备车查 `S15.quote / expires` 与同服务容量，就地销售查 `S17.local`。退运核 `input.S.exitDue` 和可退金额。后单查 `C12.next / buffer`，可替代载货查 `C13.other` 及证据期限。相同净额不再加机会差。等待搜索需 `C13.search / deadline` 和落空后的可执行路径。无可靠概率只列分支。详见[双方备选](batna.md)。
- **P1、P2**　`S08.handling` 是本口径唯一常规必需的 P1 总额。改期、转库、信用或余鲜硬限、额外工资、自留责任等 P1 仅在触发时核实。P2 无常规必填，暂缓拆分固定管理和信用估值。实际已知的硬义务必须先核，即使其精细估计被暂缓。

## 派生量及记账边界

下表解释依赖图的量纲和方向。使用原始精度汇总，单价和油耗不提前取整。对外报价与订单沿用安全整数美分。只有最终承受额向下、最低额向上到美分。一个报价对应一车、一单、一批，一个周期含一去一回。存在拆单或多站时停用该简化关系。

| 计算对象 | 依赖和限制 |
|---|---|
| 可装量与未锁量 | `calc.S.available` 为在库减锁定减未锁次品，`calc.S.open` 为请求减锁售。先排除不足、负量和重复归属 |
| `S01.goods` | 同价整批实购箱数乘合同净单价。例取[一月合成采购](../../data/scenarios/gala-jan/shipper/operations.json)的 27.675 美元/箱乘 1,000 箱得 27,675 美元。仅验证精度。01 的净货款字段用来对账，不能与其乘积重复入账 |
| `S03.lockShare / S04.openShare / S04.openNet` | 锁售比例为已签占请求的百分比，未锁为其补数。未锁净收只对未锁组计算。01 总额与组成项只能选一个金额入口，前者保留作校验 |
| `S17.exit` | 当前未清退出义务减可收退款。无退货权有证据时排除退款项。整批利润仍保留不可退采购成本 |
| `calc.S.max` | 同版基础费、协助费和等候封顶的美分和转换成美元，与 `offer.maxCents` 对账。最高承诺不再加预计等候费 |
| `C01.emptyCost / calc.C.loaded / C15.outCost` | 分段非油支出按里程计，牵引耗油按空重里程分别除以效率，独立冷机按运行小时乘小时耗油，合计加仑乘实际油价。空返须已确认停机且无遗漏停车等费用。去回程使用同一费率和效率只在两段适用条件一致时成立。超出范围先补证或分段重估 |
| `C02.detour / C04.extra` | 接货空驶加实载里程减直返里程，仅作诊断。新增冷机成本只对应尚未计入计划机时的事件，不能与同段已含能源的等待费成本重复 |
| `calc.C.return / incremental / cycle` | 南下行程加未覆盖扣项形成基准支出。减空返为增量，另与去程相加为整趟。可选作业差额另核。空返不可行时该增量失效，不能把空返设为零 |
| `C12.early / C13.opportunity` | 后单净值减转场支出为提前转场价值。相同截止和终点下，`calc.C.emptyNet` 是空返成本的相反数。`calc.C.best` 只对已核实且可执行的空返、其他运单和提前转场取优，再减空返净值得机会差。未确认的关键路径阻断排序。若等待或其他路径可能更优，先补齐，不能把这个子集当全局最优 |
| `C17.netLoss` | 仅取消分支使用已发生支出减可收回金额。不得同时计入完整履约费用 |

`derive` 的依赖是使用该计算时必须核实的来源。`best` 的互斥备选按可执行性筛选，不能把无本订单据的分支按零参与取优。图是结构校验，不执行上述业务运算。旧文件中已经提供派生总额时，01 的原校验保持原样。本映射不要求人工再填结果，也不允许同时启用结果和分项作为两笔收入或成本。

## 缺失与可见性

| 证据状态 | 行为 | 例子 |
|---|---|---|
| unknown，未知 | 必需时暂停该方案，若有独立证据仅展示可解释边界 | 备车没回复，保留待核状态，不能宣称没有备选 |
| absent，确认不存在 | 凭有效证明排除对应对象或路径，不生成零价选项 | 明确无法提供该时段冷车，剔除该报价 |
| zero，已知为零 | 需同版本凭证和字段允许零，只有此时按零计 | 合同明确无额外扣项。燃油效率不允许用零 |
| not_applicable，不适用 | 记录未触发原因后跳过，不能用于必需字段 | 未选司机协助，不要求司机额外作业时长与成本 |

- **A**　按[市场快照](../../src/resource/open-resources/market.ts)精确选日，采购前一日，其他值严格早于决策日且不超过 7 天。回程唯一按 `return_freight_date + lane=return` 对齐。低、中、高属于同一条记录，只能作一次市场证据。主流中心优先，缺主流才用全区间中心。采购、销价与合同分开，市场供需等级不能保证有车。
- **B**　逐项见主表 `conversion`、`publication_date`、`effective_date` 与 [来源档案](../../data/economics/sources.json)。例如区域柴油按美制加仑、税费与地区核对，但原周一观测日不能证明已发布。行业含油总率、非油加分段燃料、财报分部及本车账只作互斥对照。未证实发布时点、适用地、支付方向和包含项时不用作历史已知值。
- **C 与 E**　旧车型效率、异地货损等 C 只作隔离压力对照。9 项 P0 缺证项为 `S06.loss`、`S06.bruise`、`S06.downgrade`、`S06.discount`、`S06.resale`、`S06.salvage`、`S10.delay`、`C09.receipt`、`C13.match`。14 项 E 一律不自动赋值，不用随机数、行业平均或历史分位代填。例如直签服务无需平台协助实收，依赖平台付款的方案必须另核。
- **时间隔离**　严格历史还需可证明的发布或取得时点和生效版本。全样本范围只用于离线核查，不向过去填值。苹果原报缺哈希的产地日期为 2026-08-12、09-02，销地日期为 2025-10-14、10-15 和 2026-05-26、08-26，保留[质量报告](../../data/economics/quality.json)标记。七日变动 92 对的中位数和 P75 均为零，只反映重复报价。固定参数情境须标 `synthetic`，不能充作当时已知事实。事后售价、事后价差及 `evaluation_only.csv` 不进映射依赖或决策。实际等待 `C08.wait` 也只供事后结算核验。
- **交易隔离**　双方各取公开条件和本方输入，车队获知报价提议，不获知货主预算。货主只见已发出的报价及期限，不读取车队价表、底价、实际成本和后单。`calc.S.max` 用公开结果，禁止指向 `C08.quoteCap` 等车队政策。映射检查不打开企业情境文件，不需要另一方私有目录。操作系统级隔离仍由部署方负责。

## 与 01 实现的差别及待确认选择

[货主加载器](../../clients/shipper/index.ts)和[车队加载器](../../src/resource/protected-business-resources/scenario.ts)仍按原结构校验整套合成文件。`base` 是研究最小集，不是裁掉原文件字段的许可。现有[企业经营模板](../../data/decision/02_operations/inputs.template.json)及[授权模板](../../data/decision/03_authorization/rules.template.json)仍为空。`.gap` 也不表示可以向对方请求这些私有值。

- [当前组装](../../src/main.ts)仍要求五类市场完整，车队沿用市场里程和周油价，核若干标志、余驾为正及车辆可用。当前没有完整动态排班，不能证明能赶到提货或下一单。时间先作固定条件。[当前核价](../../src/execution/capability-engine/backhaul.ts)两段共用机时，包含市场低端及机会差加目标的门槛。旧数据不满足新增证据时仍可回归，不得宣布基准已具备自动执行条件。
- [任务入口](../../src/coordination/task-manager/backhaul.ts)可提交基础费出价、月台和协助。等候封顶是选定月台后的联动结果，不能独立改写。改条件后重新核版本、候选、可用性、期限和审批。旧[固定脚本](../../test/backhaul-demo.ts)与 2026-09-01 快照隔离，固定箱数、价差预留、损耗分支和轮次不成为新输入。
- **需团队确认**　货主最低利润按正常履约还是最坏情境保留，最大损失分母和可采信上界如何定义。车队最低增量相对空返还是最佳备选，整趟是否为绝对硬限，折扣基准是否批准引用市场中心。双方另需确认月台保证失约证据、是否允许单独协商封顶、司机劳动及无偿等待覆盖。没有批准前不以偏好替代硬约束，也不创设止损、支付或派车权限。

## 从仓库根目录只读核查

```sh
python data/economics/test_build.py
python data/economics/build.py --check
python data/economics/test_model_inputs.py
python data/economics/check_model_inputs.py --check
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

新增检查只核 ID、优先级、证据门槛、量纲、依赖方向、互斥口径和两侧可见性。运行时单侧加载及事后表改动或缺失的回归见[跨端测试](../../test/backhaul-scenario.test.ts)。所有命令均不生成新的业务决策或重写研究字典。
