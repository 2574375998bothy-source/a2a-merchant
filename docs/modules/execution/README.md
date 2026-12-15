# 04 · 执行层

[模块手册](../README.md) · [系统调用图](../../architecture/v0.2.md) · [本层源码](../../../src/execution/)

标准询价、例外方案选择和人工审批各有独立入口。最终能否成交，由能力引擎根据已确认版本与当前库存复核。

| 模块 | 公开入口与职责 |
| --- | --- |
| [Capability Engine](capability-engine.md) | `evaluateCandidates` 区分约束并生成候选标识。`assessBackhaul` 计算回程报价和附条件方案，`validateBackhaulQuote` 复核当前报价。商品业务使用 `assess`、`validateApproval` 和 `commitOrder`。 |
| [Merchant Agent](merchant-agent.md) | `proposeBackhaul` 用本地模拟模型或纯规则给出协商建议。商品业务使用 `proposeTerms` 在委派后选择交期，也可由异步选择器指定其他可行候选。 |
| [Human Approver](human-approver.md) | `reviewOutcomes`、`reviewNote` 定义审批决定、后续状态及内部备注约束。 |

## 用同一笔需求区分三种决定

假设库存充足，买家要 10 件、3 天内交付，总预算 900 元。3 天目录总价为 1,000 元，降幅 10%。

1. **算价**　标准询价返回 `escalation_suggested`，买家还看不到特殊报价。
2. **选方案**　明确委派后，商家代理选出 3 天、900 元的候选，任务进入 `awaiting_approval`。
3. **审批**　批准当前版本后，买家看到报价并可确认。此时库存没有变化。
4. **执行**　买家确认时重新检查条件。成功后[受保护业务资源](../resource/protected-business-resources.md)才会扣减库存、生成订单。

全程由 [Task Manager](../coordination/task-manager.md) 协调。设计理由见 [ADR 009](../../decisions/v0.2.md#adr-009)。
