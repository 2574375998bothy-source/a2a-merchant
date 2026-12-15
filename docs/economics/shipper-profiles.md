# 02A.1 · 两批 Gala 货主补证对照

两单原始库存均够，缺仓方放货证据。补经营记录后，货主侧支持本次提货及保证月台。再补确认政策，1 月许可与额度材料齐全，2 月明确禁止自主确认。三组都不产生审批、订舱、报价或付款。

[1 月经营](../../data/economics/synthetic/shipper-lots/gala-jan/operations.json) · [1 月确认](../../data/economics/synthetic/shipper-lots/gala-jan/confirmation.json) · [2 月经营](../../data/economics/synthetic/shipper-lots/gala-feb/operations.json) · [2 月确认](../../data/economics/synthetic/shipper-lots/gala-feb/confirmation.json) · [本地核对](../../clients/shipper/operating-profiles.ts) · [对照测试](../../clients/shipper/operating-profiles.test.ts)

## 三组结果

原始金额来自[02A 单据表](shipper-readiness.md)。美元按原始精度核算。表中 P 是核对过的本单采购净额，R 是全锁净回款，H 是新增处理费。履约列仅指货主一侧的证据。

| 月份与材料 | 库存 / 发运（箱） | 放货与保证月台 | P / R（美元） | H（美元） | 02A 经营缺口 | 确认材料 |
|---|---|---|---|---|---|---|
| 1 月原始 | 1000 / 1000 | 未知 | 27675 / 32500 | 申报 500 待核 | 12 项 | 许可、额度未知 |
| 1 月加经营 | 1000 / 1000 | 支持 | 27675 / 32500 | 核对 500 | 11 项 | 许可、额度未知 |
| 1 月再加确认 | 1000 / 1000 | 支持 | 27675 / 32500 | 核对 500 | 11 项 | 许可为真，额度 3100 |
| 2 月原始 | 1000 / 900 | 未知 | 24907.50 / 28800 | 申报 400 待核 | 12 项 | 许可、额度未知 |
| 2 月加经营 | 1000 / 900 | 支持 | 24907.50 / 28800 | 核对 400 | 11 项 | 许可、额度未知 |
| 2 月再加确认 | 1000 / 900 | 支持 | 24907.50 / 28800 | 核对 400 | 11 项 | 明确禁止，无需额度 |

两批实购单价均为 27.675。2 月剩余 100 箱只有在库记录，货权未经证实，未计入本单采购、放货或销售。两份原授权的全包预算分别为 4000 和 2900，最低利润均为 500。付款额度均为 0，自动付款关闭。旧限额不参与核对。

## 独立模拟假设

四份补证均为虚构。每份的来源、版本、场景、批次、发运编号和时间适用于文件内所有项目。使用原决策日当地 08:00，补证于 07:30 观测，有效期为 [07:00, 10:00)。观测不得晚于决策。过期经营资料拒收，过期确认政策单列并撤去许可和额度，保留原授权。

- **仓方** 假设仅同意放行本单实购量，提货窗口为 [12:30, 14:00)，覆盖原定 13:00。模拟货物要求 31°F，与原订单一致。验收截止等于各自原送达日 10:00，晚一分钟即冲突。两档月台均可承诺，预约内部新增成本为明确的 0，保证档分别为 35、40 美元。这里没有检查车队能力。
- **处理费** 每项每单收一次。虚构的出库分级分拣 sorting 为 300、240 美元，发运前整批质量复检 reinspection 为 200、160 美元，分别核对原申报 500、400。独立作业不含货款中已付的预冷、打托，也不含司机协助、月台承诺或销售已扣项目。只收这两类范围明确的项目，按[查重规则](double-counting.md)拒绝重收和合计差异。
- **财务** 假设各自本批原采购净额全部不可退，原最低利润按硬约束解释。没有从行情、对方成本或报价倒推金额。
- **备选** 1 月模拟查明截至 2 月 23 日结算无可比路径，清单为空。2 月模拟当地转售，07:20 已观察、09:00 到期，按同批、同风险、等价终态和 2 月 29 日相同结算截止核对。按[3B](economic-model.md)定义，25500 美元 futureNetUsd 已扣路径剩余支出及切换费，尚未扣共同沉没采购款，不能当作备选净利润。清单未知、唯一候选过期或无法证明可比时均待核。未求最优路径或运费上限。
- **权限** 模拟主体 sim-shipper-delegate 仅用于 confirm-shipment，绑定原 policyId。独立的 mayConfirm 表示许可，confirmLimitUsd 表示本动作额度。显式零额度仍是有值，缺失则未知。材料齐全不代表金额获批，明确禁止或缺证均不证明已获人工授权。maxAllInFreightUsd 与 payment.automaticLimitUsd 不提供确认权。

## 复用及接入边界

从[旧加载器](../../clients/shipper/index.ts)取得 scenario。按顺序调用 checkShipperProfile(scenario)、checkShipperProfile(scenario, facts)、checkShipperProfile(scenario, facts, policy)。第四参数默认 guaranteed，可指定 reserved。函数不读文件。测试在内存深拷贝上改动单项，库存少一箱等旧入口拒绝的输入直接在副本测试。

- **02A** 每次均调用 [prepareShipperOperatingInputs](../../clients/shipper/operating-inputs.ts)。仅映射 additionalHandlingServices、独立未锁组的 openUnitUsd 和两个确认字段。原单全锁，无需估价。原始多出的缺项是 order.additionalHandlingServices。其余 11 项原样保留。
- **02B** 仍需接入 checks.inventory、checks.temperature、checks.deadline、checks.assist、checks.coverage、purchase.nonRefundable、dock.ready、dockCostUsd、profitMode、options 和 input.S.lossBound。补证中的独立核对不消除这些缺口，协助、完整费用覆盖及损失上界仍缺材料。readiness 只汇总库存、放货、时段、温度、验收和所选月台。missing 与 conflicts 分列，明确冲突优先。
- **04B** 仍需按主体、动作、具体版本、撤销状态和实际承诺核对权限及企业硬限制。[S20.maxOpen](../../data/economics/model-inputs.csv) 对应 risk.maxUncommittedCartons，两单均为 0。仅测试副本将 1 月改为 998 箱锁售 32435 美元，2 箱按独立模拟渠道每箱 32.50 估计，合计仍为 32500。openRisk 单列冲突，即使确认材料齐全也不可据此自主执行。

在工作树根目录运行 `node --test clients/shipper/operating-profiles.test.ts`。所有补证及结果只留在货主本机，原始订单和生产入口未接入。
