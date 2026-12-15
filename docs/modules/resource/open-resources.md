# Open Resources · 公开商品和交期

[模块手册](../README.md) / [资源层](README.md) · [公开入口](../../../src/resource/open-resources/index.ts) · [模块测试](../../../src/resource/open-resources/index.test.ts)

## 冷链回程

`backhaulData()` 保留固定旧快照。[marketSnapshot(asOf)](../../../src/resource/open-resources/market.ts) 只查当期字段，按来源日与回程方向核对价格、时效、单位和唯一性。`loadOrderScenario(id)` 从公共订舱文件生成带日期的班次，返回 `OrderScenario`。两端复用公开的十进制、时间和合成来源校验。该模块不读取车队或货主经营、授权、事后对照。详见[缺项说明](../../scenarios.md)及[模块测试](../../../src/resource/open-resources/scenario.test.ts)。

## 调用与结果

`deliveryOptions()` 提供模拟商品服务选项，每项有稳定的 `resourceId`、服务名称 `service`、天数和单价。默认仍为 1 天 110 元、3 天 100 元、5 天 95 元。

`catalog(stock, services?)` 将库存数与模拟商品的 `name`、`options` 组合。公开 GET 和 MCP 的 `catalog` 工具都通过 Task Manager 取数，选项只显示天数与单价。

## 边界与异常

每次调用新建选项数组，调用方修改返回值不影响后续结果。当前库存来自[受保护业务资源](protected-business-resources.md)，目录查询不预留库存。目录不含内部折扣阈值、审批记录或客户数据。

## 验证

核对库存、价格和返回字段，修改一次返回的选项后重新查询。[算价逻辑](../execution/capability-engine.md)独立排序。调整目录顺序不改变候选标识。

```sh
node --test "src/resource/open-resources/*.test.ts"
```

**待讨论**　增加商品或交期时，如何表示目录版本、适用时间和可公开的库存精度。
