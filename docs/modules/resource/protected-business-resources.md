# Protected Business Resources · 库存与订单

[模块手册](../README.md) / [资源层](README.md) · [公开入口](../../../src/resource/protected-business-resources/index.ts) · [模块测试](../../../src/resource/protected-business-resources/index.test.ts)

## 冷链回程

[loadCarrierScenario(id)](../../../src/resource/protected-business-resources/scenario.ts) 通过 Open Resources 的 `index.ts` 读取共享订单，独立校验车队车辆、排班、经营与政策文件，返回 `order`、`operations` 与 `authorization`。不加载货主私有文件。`BackhaulBookings` 按本场景班次检查占用，通过任务与版本关联报价，写入由上层事务保护。[合成数据校验](../../../src/resource/protected-business-resources/scenario.test.ts) · [双端字段与命令](../../scenarios.md)

### V1 模拟车队资料

[loadCarrierEconomics](../../../src/resource/protected-business-resources/carrier-v1.ts) 只在[场景服务显式启用 V1](../execution/capability-engine.md)时组合 [carrier-runs](../../../data/economics/synthetic/carrier-runs/) 与 [carrier-costs](../../../data/economics/synthetic/carrier-costs/) 的同名 JSON。核对车、司机、班次、来源、版本和决策时点有效期。通用必需值缺失或格式错误时停止启动，不能代入旧数据。原订单和第一班额度由原加载器提供，补充档案不得覆盖。更新文件后重启以加载新快照。

两单使用同一组单车模拟假设。周柴油仅作采购价代理，实载 1240 英里单独给定。直接空返、南下接单、去程冷机分别运行 0、43、36 小时。非油支出按空返 820、接单 1030、去程 1190 美元列示，前两项只计可避免支出。等待另列，预约 45、其余档 60 美元，独立分摊 680 美元只入整趟。等待封顶不参与成本。仅支持分项输入，不接受预填成本总额。

协助选中且有履约证据时，`net` 单列协助成本，`in_costs` 改用含协助的 `assistedNonFuelUsd` 并禁止重复扣款。空返须可行且可比。`options: []` 明确没有其他备选，未调查不能填空数组。备选净贡献相对同一空返，核对可执行性、观测、过期和结算截止。当前模拟关闭市场低端和硬底价开关，启用以公开参考价为基准的原分档折扣。仅适用于对应模拟班次。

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
