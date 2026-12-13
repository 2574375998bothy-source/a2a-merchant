# Merchant Agent · 选择委派方案

[模块手册](../README.md) / [执行层](README.md) · [公开入口](../../../src/execution/merchant-agent/index.ts) · [模块测试](../../../src/execution/merchant-agent/index.test.ts)

## 调用与结果

只有 [Task Manager 的委派分支](../../../src/coordination/task-manager/quotes.ts)调用 `proposeTerms(assessment)`。输入是 [Capability Engine](capability-engine.md) 计算的 `Assessment`。没有例外候选时原样返回 `standard`。存在候选时选交期最短的一项，输出带 `offer`、内部依据和 `awaiting_approval` 的 `Plan`。

## 边界与异常

当前使用确定性规则，模型调用和 Token 计数均为零。模块不保存任务，不修改用户约束，也没有审批或写订单的权限。买家在商家批准前看不到这份报价。确认时由能力引擎复核已选条款，无需再次选择方案。

## 验证

输入多项不同交期的候选，核对结果为最快可行方案且仍需审批。对照[执行层示例](README.md)，检查标准路径只建议升级。

```sh
node --test "src/execution/merchant-agent/*.test.ts"
```

**待讨论**　如何比较交付速度、商家收益与人工介入率。若引入模型，应另行设计超时和失效方案的处理。
