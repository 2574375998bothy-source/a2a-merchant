# Open Resources · 公开目录和配送条款

[模块手册](../README.md) / [资源层](README.md) · [公开入口](../../../src/resource/open-resources/index.ts) · [模块测试](../../../src/resource/open-resources/index.test.ts)

## FreshLink 公开数据

商家维护[版本化目录](../../../src/resource/open-resources/freshlink.v1.json)。首次查询时从本地加载并校验，各接口返回副本。目录不依赖数据库，也不读取订单和库存。修改 JSON 后重启进程生效。更换目录版本时应同步检查与[受保护资源种子](protected-business-resources.md)的版本和 SKU 引用。

| 接口 | 返回内容 |
|---|---|
| `getCatalog()` | 版本、商家名称、币种、时区、配送日、商品列表、标准配送和公开政策 |
| `getProduct(sku)` | 单个商品，未知 SKU 返回 `undefined` |
| `getDeliveryTerms(zone)` | 指定配送区的标准服务，未知区域返回 `undefined` |
| `getPublicPolicies()` | 服务范围、可申请的优惠条件、批次组合与配送调整等能力 |

### 目录数据字典

| 字段 | 约定 |
|---|---|
| `version` / `supplier` | 当前为 1.0.0 和 FreshLink Food Supply |
| `currency` / `timeZone` / `deliveryDay` | MYR，金额使用整数 sen。Asia/Kuala_Lumpur 当地时间，D+1 表示次日 |
| `products[].sku` / `name` / `pack` | 商品唯一编码、名称、箱规，基准目录含 12 个 SKU |
| `unit` / `coldChain` / `unitPriceSen` | 按箱计量、冷藏要求、每箱目录价 |
| `minimumCases` / `standardDaysLeft` | 商品起订箱数与标准到货剩余天数。起订量不代表起送量 |
| `delivery[].zone` / `service` / `from` / `until` | Z1 和 Z2 的早班冷链，05:30 起、07:00 前送达 |
| `delivery[].minimumCases` / `feeSen` | 标准服务 8 箱起送，运费 1,000 sen |
| `policies.scope` / `discounts` | 业务范围与公开申请条件，实际能否优惠由当次询价决定 |
| `batchMix` / `deliveryAdjustment` / `exceptions` | 是否开放批次组合、配送调整及例外申请 |

例如 6 箱 `MILK-001` 满足商品起订量，按目录含运估算 RM298，但未达标准早班起送量。是否有合格库存、能否加站及是否需要审批均由[能力引擎](../execution/capability-engine.md)结合内部资源计算。

### 公开边界

目录只接受已声明的字段。版本错误、商品或区域重复、价格非整数、时间窗口无效或混入私有字段时拒绝加载。不在目录中保存客户、余量、批次、班次、成本或内部价格授权。

## 原工作台兼容接口

`catalog(stock)` 将调用者提供的库存数与模拟商品的 `name`、`options` 组合。每项 `DeliveryOption` 含天数与单价。当前按交付速度排列，1 天 110 元、3 天 100 元、5 天 95 元。公开 GET 和 MCP 的 `catalog` 工具都通过 Task Manager 取数。

每次调用新建选项数组，调用方修改返回值不影响后续结果。当前库存来自[受保护业务资源](protected-business-resources.md)，目录查询不预留库存。目录不含内部折扣阈值、审批记录或客户数据。

## 验证

运行 [FreshLink 目录测试](../../../src/resource/open-resources/freshlink.test.ts)和原工作台测试，覆盖基准价格、返回值隔离、未知编号和错误数据拒绝。

```sh
node --test "src/resource/open-resources/*.test.ts"
```
