# 02B · 货主本地 V1 预算

在仓库根目录用 Node.js 24.12+ 的 24.x 运行。旧命令不带 `--economics-v1`，仍使用原核额和询价方式。

```sh
node clients/shipper/index.ts gala-jan --economics-v1
node clients/shipper/index.ts gala-feb --economics-v1 --dock=reserved --driverAssist=false --waitCapCents=10000 --baseCents=280000
node clients/shipper/index.ts gala-jan --economics-v1 --dock=guaranteed --driverAssist=true --assistCents=7500 --waitCapCents=7500
node clients/shipper/index.ts gala-jan --economics-v1 http://127.0.0.1:4312
```

默认预约月台、无协助。金额参数为非负整数美分。无等候封顶或选协助却缺协助费时，只展示总额和缺项。可省略基础费查看范围。flexible 档缺少独立承诺和成本，不借用预约档。模拟试价不代表服务报价。

本机服务按[场景说明](../scenarios.md)启动，客户端只用本机模拟买家凭据。此时不传任何金额，沿用一次询价并核对同版公开条款、班次、报价有效期和最高支出。没有报价时看 quoteStatus。所有私有结果留在本机。

[预算函数](../../clients/shipper/shipment-budget.ts)按候选独立求值。用 loadShipperScenario(id) 获取 scenario，调用 evaluateShipment(scenario, loadBudgetEvidence(scenario), terms, offer)。offer 可省略。原始资料和[补证](shipper-profiles.md)按历史决策时刻核对，在线报价按当前服务时间复核。

[独立模拟声明](../../data/economics/synthetic/shipper-lots/v1-checks.json)只覆盖对应版本的两批货。假设采购、销售净额、分拣复检和月台作业各计一次，仓方允许所选司机协助，销售合同把本批净收入的最大扣减限制为 1%。此上界仅核风险，不重复扣收入。三项都是模拟假设。没有请求协助时该项不适用。

- evidence 保留原缺口，并分列已核实、不适用、待补和冲突。assessment 表示当前企业判断，blocked 或 conditional 时不得据金额判断放行。confirmation 单列独立许可，autonomousAmount 只比较金额。任何结果均不授权执行。
- 按[经济模型](economic-model.md)计算。amountsCents 中 R、P、H、K 为净收入、采购、额外处理和月台成本，M 为扣除后三项的余额。L 为硬最低利润，软目标另列。V 为最佳可比路径净利润，B 和 U 为总预算与确认总额度。binding 列出共同限制企业金额的项目。
- 最高承诺为基础费加协助费和等候封顶，实际结算未知。内部按精确十进制比较，显示金额和上限向下到美分。负上限保留，无经济约束标 unbounded，缺证时 conditional 字段只列已知限制。null 表示未知或不适用，不能按零使用。
