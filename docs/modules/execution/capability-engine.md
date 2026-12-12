# Capability Engine · 计算报价与复核订单

[模块手册](../README.md) / [执行层](README.md) · [公开入口](../../../src/execution/capability-engine/index.ts) · [模块测试](../../../src/execution/capability-engine/index.test.ts)

## 调用与结果

[assess(demand, stock)](../../../src/execution/capability-engine/pricing.ts) 读取[公开目录](../resource/open-resources.md)，返回 `Assessment`，含标准结果 `standard` 和例外候选 `exceptions`。

| 条件 | 结果 |
| --- | --- |
| 数量超过当前库存 | `unavailable`，无候选 |
| 期限内存在目录价或降幅不超过 5% 的选项 | 优先目录价，同档选最快，进入 `awaiting_confirmation` |
| 仅存在降幅大于 5% 且不超过 15% 的可行选项 | `escalation_suggested`，候选供委派路径选择 |
| 其他情况 | `needs_revision`，给出调整建议 |

`commitOrder(current, at, resources)` 通过调用方提供的 `stock`、`hasApproval`、`placeOrder` 复核与写入，返回结果状态、原因和审计事件信息。

## 边界与异常

折扣等级用整数金额比较，显示百分比只用于解释。标准报价复核同一价格和交期。例外报价必须来自委派路径、仍在候选集合中且有同版本批准事件。复核时库存不足返回 `unavailable`。缺少审批、条款变化或实际扣减失败触发 `409 INVALID_STATE`。事务和任务状态由 [Task Manager](../coordination/task-manager.md) 协调。

## 验证

确认缺少同版批准时不会调用下单接口。结合[报价边界测试](../../../src/coordination/task-manager/quotes.test.ts)检查 5%、15% 及整数金额临界值。

```sh
node --test "src/execution/capability-engine/*.test.ts"
```

**待讨论**　接入外部商家后，如何处理报价锁定、预留库存和远端提交结果未知的情况。
