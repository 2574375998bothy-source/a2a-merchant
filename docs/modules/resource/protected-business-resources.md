# Protected Business Resources · 批次、运力、授权与订单

[模块手册](../README.md) / [资源层](README.md) · [公开入口](../../../src/resource/protected-business-resources/index.ts) · [模块测试](../../../src/resource/protected-business-resources/index.test.ts)

## FreshLink 的商家数据

本模块使用[版本化模拟数据](../../../src/resource/protected-business-resources/freshlink.v1.json)初始化 SQLite。金额以整数 sen 表示，时间为马来西亚当地次日的 `HH:mm`。两个配送区共 8 家虚构门店、12 个 SKU、36 个库存批次和 4 个冷链班次。每次询价只读当前事实，不预留库存或运力，也不生成订单。

| 内部查询 | 数据表与用途 |
| --- | --- |
| `getInventoryFacts(sku)` | `inventory_batches` 提供实存、已占用、到货剩余保质期，由执行层计算可用箱数 |
| `getDeliveryFacts(storeId)` | `stores`、`delivery_runs`、`delivery_stops` 提供本区班次和该店原有到站时间 |
| `getRouteFacts(runId, storeId)` | `travel_times` 连同相邻站点、卸货时间给出插单所需数据，无已知路径时返回 `null` |
| `getPricingAuthority(sku, batchId)` | `pricing_rules` 按商品和批次核实授权价、底价和短保确认条件，无规则时返回 `null` |
| `getFulfillmentCosts(runId)` | `fulfillment_costs` 记录各班次的新增履约成本 |
| `getApprovalRules(runId)` | `approval_rules` 记录加站审批人和免运条件 |

运行时用 `storeIds()` 校验身份绑定。门店、其他客户、批次标识、精确余量、底价、车次和成本均为内部数据。两条协议路径都没有读取这些表的工具。执行层负责核算可行性和授权额度，买家仅接收允许披露的结果。个人 Agent 的销量预测和未授权预算不属于商家种子数据。

## 插单怎样保护后续客户

每个配送区各有一班早车和午车。8 家门店中，6 家在早班计划内，另 2 家（BREAKFAST、DELI）有完整的插入路段。校验要求起点、终点和班次属于同一区，站序连续，原行车时间、卸货时间与约定时限相容。具备插单路径仅代表可以计算，最终能否插单还取决于运力和时限。

`getRouteFacts` 从末站倒推，按每站原计划发车时间与实际卸货完成时间中较晚者计算发车时刻。`nextLatest` 给出能够同时满足所有后续客户的下一站最晚到达时间。例如 Z2 加送 DELI 后预计 06:07 到 BISTRO。如果末站 JUICE 的时限从 06:55 提前到 06:47，BISTRO 的有效时限就会从 06:12 提前到 06:06。即使 BISTRO 本身接受 06:07，执行层也会排除这次插单。

## 初始化与复位

在独立演示库连接上构造 `new FreshResources(db)`。`initialize(catalog, variant)` 首次建表导入，重复调用会核验已有数据并保留变化。`freshlink_seed` 记录种子版本、目录版本与场景。已有库遇到不同场景或版本会拒绝启动。`verify(catalog)` 复查表完整性、SKU、占用、授权价、时刻、区域、路段与运力。`reset(catalog, variant)` 仅重载本模块的 FreshLink 数据。调用方可用外层事务同步复位演示任务，任一步失败都可回滚。

| 场景 | 与 `base` 不同的内部事实 |
| --- | --- |
| `stock-low` | M2 未占用库存只剩 5 箱 |
| `shelf-life` | M2 到货只剩 2 天保质期 |
| `early-full` | Z1 早班满载 |
| `tight-stop` | Z1 早班下一站最晚到达时间收紧至 06:40 |
| `noon-full` | Z1 午班满载 |
| `low-saving` | Z1 午班新增履约成本升至 RM5，节约 RM9，低于运费 RM10 |

## 原有单商品业务

`BusinessResources` 持有注入的 SQLite 连接。`stock()` 返回当前库存，`orderId(taskId)` 返回订单 ID 或 `null`。`placeOrder(record, at)` 读取已审定版本的数量、总价和天数，在库存充足时扣减并插入订单，成功返回 `true`。

## 边界与异常

条件扣减未命中时返回 `false`。`orders.task_id` 唯一，任务和版本共同引用方案。[能力引擎](../execution/capability-engine.md)在写前验证成交条件。资源方法依赖外层 [MemoryLogs.write](memory-logs.md) 的事务，单独调用不会自行开启事务。订单写入异常必须向外传播，让扣减一起回滚。

## 验证

[FreshLink 模块测试](../../../src/resource/protected-business-resources/freshlink.test.ts)覆盖两区数据、查询隔离、全部场景、无效数据、重复初始化和复位回滚。原有业务另见[持久化与并发测试](../../../test/persistence.test.ts)，两笔各 60 件的确认竞争初始 100 件库存，预期仅一笔成交，余量 40。

```sh
node --test "src/resource/protected-business-resources/*.test.ts"
```

**待讨论**　更换远端订单系统后如何对账、标记未知结果和防止重试重复下单。
