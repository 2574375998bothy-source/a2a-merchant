# Merchant Agent · 选择委派方案

[模块手册](../README.md) / [执行层](README.md) · [公开入口](../../../src/execution/merchant-agent/index.ts) · [模块测试](../../../src/execution/merchant-agent/index.test.ts)

## 调用与结果

`proposeTerms(assessment)` 接收 [Capability Engine](capability-engine.md) 计算的 `Assessment`。没有例外候选时原样返回 `standard`。[同步委派](../../../src/coordination/task-manager/quotes.ts)传入全部可行候选，由本模块选出交期最短的一项。[异步规划](../../../src/coordination/task-manager/planner.ts)只传入选择器选中且通过复核的候选。

选定后，方案进入 `awaiting_approval`，内部快照保留候选的 `selection`。商家看到的审批说明使用与 `offer` 相同的总价和交期，并保留能力引擎给出的折扣审批依据。例如，1 天和 3 天均可行时，若选择器选中 3 天，说明会写明“拟报价 940 元，3 天交付”。当可行例外里有同价同交期的服务时，说明还会列出选中的服务名称。

## 边界与异常

当前使用确定性规则，模型调用和 Token 计数均为零。模块不保存任务，不修改用户约束，也没有审批或写订单的权限。买家在商家批准前看不到这份报价。确认时由能力引擎复核已选条款，无需再次选择方案。

## 验证

输入多项不同交期的候选，核对结果为最快可行方案且仍需审批。对照[执行层示例](README.md)，检查标准路径只建议升级。

```sh
node --test "src/execution/merchant-agent/*.test.ts"
```

**待讨论**　如何比较交付速度、商家收益与人工介入率。若引入模型，应另行设计超时和失效方案的处理。
