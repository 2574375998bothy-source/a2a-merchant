# Protected Business Resources · 库存与订单

[模块手册](../README.md) / [资源层](README.md) · [公开入口](../../../src/resource/protected-business-resources/index.ts) · [模块测试](../../../src/resource/protected-business-resources/index.test.ts)

## 冷链回程

[loadCarrierScenario(id)](../../../src/resource/protected-business-resources/scenario.ts) 通过 Open Resources 的 `index.ts` 读取共享订单，独立校验车队车辆、排班、经营与政策文件，返回 `order`、`operations` 与 `authorization`。不加载货主私有文件。`BackhaulBookings` 按本场景班次检查占用，通过任务与版本关联报价，写入由上层事务保护。[合成数据校验](../../../src/resource/protected-business-resources/scenario.test.ts) · [双端字段与命令](../../scenarios.md)

## 调用与结果

`BusinessResources` 持有注入的 SQLite 连接。`stock()` 返回当前库存，`orderId(taskId)` 返回订单 ID 或 `null`。`placeOrder(record, at)` 读取已审定版本的数量、总价和天数，在库存充足时扣减并插入订单，成功返回 `true`。

## 边界与异常

条件扣减未命中时返回 `false`。`orders.task_id` 唯一，任务和版本共同引用方案。[能力引擎](../execution/capability-engine.md)在写前验证成交条件。资源方法依赖外层 [MemoryLogs.write](memory-logs.md) 的事务，单独调用不会自行开启事务。订单写入异常必须向外传播，让扣减一起回滚。

## 验证

检查订单引用与持久化版本对应。另见[持久化与并发测试](../../../test/persistence.test.ts)，两笔各 60 件的确认竞争初始 100 件库存，预期仅一笔成交，余量 40。

```sh
node --test "src/resource/protected-business-resources/*.test.ts"
```

**待讨论**　更换远端订单系统后如何对账、标记未知结果和防止重试重复下单。
