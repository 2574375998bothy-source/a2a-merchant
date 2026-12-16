# 02A · 货主本地核算资料

两单的同批库存都够发，锁售净回款分别为 32,500 和 28,800 美元。两单还缺仓方放货承诺、处理费覆盖清单和独立确认授权等材料。库存充足只回答箱数问题，不能证明整单可履约。

[核算函数](../../clients/shipper/operating-inputs.ts) · [专项测试](../../clients/shipper/operating-inputs.test.ts) · [01 场景](../scenarios.md) · [01.5.3B 货主模型](economic-model.md#2-货主单侧账) · [公式映射](../../data/economics/formula-map.csv) · [查重规则](double-counting.md)

## 01 已做的校验

1. [公开订单加载器](../../src/resource/open-resources/scenario.ts)校验合成来源、归属、种类、场景、来源版本、有效期、时区、当地决策日、提送次序、线路、货品、箱数和温度，生成班次并读取当期市场。
2. [货主经营记录](../../clients/shipper/index.ts#L8)复核来源和观察时点，要求仓库、采购、销售批号一致，发运编号等于场景编号。还检查库存够用、实购量和计划量均等于订舱量、锁售不越界、单价乘量等于采购净额、已含服务为文本列表。金额和箱数使用公开工具校验。
3. [授权加载器](../../clients/shipper/index.ts#L38)检查政策来源、期限、编号、最低利润、总预算、付款开关与额度、审批角色和风险字段，拒绝自动付款及超过 100% 的收入损失限值。[旧核额](../../clients/shipper/index.ts#L50)另核两份私有记录的场景一致性。旧 `limitCents` 仅回归，1 月 382500、2 月 290000 美分。

## 本地核算资料表

金额单位为美元。来源为 [1 月订单](../../data/scenarios/gala-jan/order.json)、[经营](../../data/scenarios/gala-jan/shipper/operations.json)、[授权](../../data/scenarios/gala-jan/shipper/authorization.json)和 [2 月订单](../../data/scenarios/gala-feb/order.json)、[经营](../../data/scenarios/gala-feb/shipper/operations.json)、[授权](../../data/scenarios/gala-feb/shipper/authorization.json)。

| 依据与核算项 | gala-jan | gala-feb | 01.5.3B 可用部分与待核项 |
|---|---:|---:|---|
| 决策日，均为洛杉矶 08:00，观察于 07:00 | 2024-01-25 | 2024-02-01 | 以 `scenarioId`、`runId` 和带时区的决策时刻定位，来源版本另存 |
| 批号，仓库均为 synthetic-wa | gala-jan-lot | gala-feb-lot | `input.S.lot` 关联库存、采购、发运。另核本批提货权 |
| 在库 − 已占 − 未占用的不可用箱 | 1050 − 30 − 20 = 1000 | 1050 − 30 − 20 = 1000 | `calc.S.available`。库存占用须排除本单，锁售不再扣库存 |
| 公开订舱 / 计划发运 / 实购箱数 | 1000 / 1000 / 1000 | 900 / 900 / 900 | 取公开 `cartons`，另两项用于核对。2 月多出的库存不计入本单采购 |
| 锁售 / 未锁箱数 | 1000 / 0 | 900 / 0 | `lockedCartons`，未锁量取订舱减锁售 |
| 锁售净额 / 未售预计合计 | 32500 / 0 | 28800 / 0 | `lockedNetUsd` 形成全锁收入 R。无需未锁单价，改变市场售价不影响回款 |
| 采购单价 × 实购箱数 | 27.675 × 1000 = 27675 | 27.675 × 900 = 24907.5 | `unitPaidUsd` 与发票净额对账一次。用作 P 前须核不可退范围 |
| 采购已含服务 / 另报处理费 | 预冷、打托 / 500 | 预冷、打托 / 400 | 缺新增服务清单，保留申报金额，`handlingUsd` 留空，待核 H |
| 最低批次利润 / 已批全包预算 | 500 / 4000 | 500 / 2900 | `minLotProfitUsd` 待明确 `profitMode` 再映射到 `profitUsd`。B 直接取 `maxAllInFreightUsd` |
| 自主确认材料 | 缺 | 缺 | 仅影响自主确认。付款额度 S22.auto 与付款开关 S22.mayPay 均不提供 U |

## 如何看结果

- `fulfillment` 只判断本批数量。来源须满足 `validFrom ≤ decisionAt < validUntil` 且观察不晚于决策。有效同批记录明确短缺才返回 `infeasible` 和差额。缺库存、凭证过期或实购凭证不足以覆盖发运量时返回 `unknown`。数量够用返回 `sufficient`。同批采购记录是合成货权依据，实际放货仍需仓方核实。
- `operatingGaps` 列出待补的履约、收支和政策资料。实购量大于发运量时，`purchase.allocation` 提醒补分摊规则，整批采购不能直接计入本次发运。不会把未知数当零。
- `permissionGaps` 单列独立的 `mayConfirm` 和 `confirmLimitUsd`。明确禁止时记 `mayConfirm.denied`。缺项清空也不执行审批。授权过期时同时停用相应预算和利润政策，保留有效库存与回款。
- `evidence` 只列所用来源、标识、时间、核对数量和申报项目。格式错误、负数、非整数箱数、扣减越界、批号冲突、锁售越界或金额矛盾会抛错，调用方应报告输入错误，不能转换成缺货。

## 正式 02 的接入点与缺口

1. 在外部客户端[命令行入口第 99–100 行](../../clients/shipper/index.ts#L99)，将来在 `loadShipperScenario` 返回之后、任何定价和 `requestQuote` 之前调用。02A 只提供纯函数，保留现有入口。有效样例可在客户端内这样取数。

   ```ts
   const { order, operations, authorization } = loadShipperScenario(id)
   const inputs = prepareShipperOperatingInputs(order, operations, authorization, order.decisionAt)
   ```

   旧加载器会先拒绝少一箱、缺必填字段、部分货批或过期材料。专项测试直接在内存中改变最少字段。若正式入口要展示这些结果，需要在[经营记录校验](../../clients/shipper/index.ts#L8)与[加载组装](../../clients/shipper/index.ts#L59)之间分开解析和业务判断，保留原入口的严格回归。
2. 仓库补同批货权、可提货承诺和互斥扣减依据。仅有汇总数无法识别总和未超库存的重复归属。核实温控、最晚验收、协助与各档月台可用性。公开送达时间不能代替验收截止。
3. 销售方补未锁组可兑现的渠道、数量和净单价。局部输入 `operations.order.openUnitUsd` 仅接收已核单价。01 的 `unsoldExpectedNetRevenueUsd` 仅供对账，不能倒推。例中 3 箱 × 27.675 得 83.025，加锁售 30000.001 得 30083.026。计算结果 `sales.openNetUsd`、`sales.revenueUsd`、`purchase.goodsCostUsd` 使用[公开 decimal](../../src/resource/open-resources/index.ts)对象，可用 `.compare('30083.026')` 精确核对，不按箱取整或直接序列化。
4. 采购和财务补退货权、净回款已扣项目、额外处理项目与独立月台支出 K。局部输入 `operations.order.additionalHandlingServices` 与采购已含清单查重。相同服务名拒绝重复计费，异名同项仍须核实 `checks.coverage`。另补损失上界与分母、同期限可执行备选或确认无备选的凭证、利润政策性质。未构造损耗、残值、备选报价、月台成本或利润偏好。
5. 授权人另给同场景、有效政策下的确认许可和额度。以上局部补证字段只用于内存核对，01 文件与加载器均未扩展。全部结果仅限货主本机使用，不发送给协议或对方。本轮不算最终上限，不报价、不自动确认、不付款。

在工作树根目录使用 Node.js 24.12+ 的 24.x 运行 `node --test "clients/shipper/*.test.ts"`、`node --test test/backhaul-scenario.test.ts`、`npm run backhaul:test` 和 `npm run check`。
