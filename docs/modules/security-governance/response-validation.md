# Response Validation · 任务交付前的一致性检查

[模块手册](../README.md) / [安全与治理层](README.md) · [公开入口](../../../src/security-governance/response-validation/index.ts) · [模块测试](../../../src/security-governance/response-validation/index.test.ts)

## FreshLink 区域仓

`validateFreshTask` 拒绝向买家返回内部数据或待审批的报价。待确认任务必须持有报价。报价按行检查正整数箱数、到货剩余天数和单价，核对总箱数与含运费的整数 sen 总额。

相关验证见[协议联调测试](../../../test/freshlink-http.test.ts)和[协商并发测试](../../../src/coordination/task-manager/freshlink.test.ts)。

## 原工作台的调用与结果

`validateTask(actor, task)` 是 [Shared Context](../coordination/shared-context.md) 返回 `Task` 前的最后一步。通过时原样返回输入视图，失败时抛出 `500 INTERNAL`。它不修改存储记录，也不尝试补全缺失的业务事实。

## 边界与异常

校验覆盖三组条件。

- 已完成的任务必须有订单 ID，其他状态不得带订单 ID。
- 待确认和已完成的任务必须有报价。
- 买家不能收到 `internal`、审批备注、旧版条款，或在上述两个报价可见状态之外收到报价。

检查范围是业务任务视图。协议消息结构由[网关](../access/agent-gateway.md)处理，金额与库存由[能力引擎](../execution/capability-engine.md)核验。

## 验证

构造带私有字段的买家响应、缺少订单或报价的已完成任务，以及提前出现订单引用的任务，确认均拒绝交付。

```sh
node --test "src/security-governance/response-validation/*.test.ts"
```

**待讨论**　新增字段和协议返回形态时，应补充哪些一致性条件以及对应的反例测试。
