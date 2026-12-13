# Capability Engine · 计算报价与复核订单

[模块手册](../README.md) / [执行层](README.md) · [公开入口](../../../src/execution/capability-engine/index.ts) · [模块测试](../../../src/execution/capability-engine/index.test.ts)

## FreshLink 标准询价与候选计算

[`assessFresh(facts, store, demand, path)`](../../../src/execution/capability-engine/freshlink.ts) 使用已认证身份对应的门店，与本轮获准共享的采购条件。它通过[公开目录](../resource/open-resources.md)读取商品和配送条款，通过[受保护资源](../resource/protected-business-resources.md)查询可履约事实。返回当前计划和候选集合，不扣库存、不占用运力、不调用模型。

| 判断 | 执行规则 |
|---|---|
| 保质期和余量 | 按到货剩余天数从短到长分配未占用的合格库存。标准询价跳过不满足商品承诺的批次 |
| 商品和配送门槛 | 先查商品起订量，再查班次起送量。低于起送量时标准路径仅给出目录估算和委派建议 |
| 顺路加站 | 按相邻站点、行车和卸货时间复算到店与离店时刻。低于起送量的插单需调度审批 |
| 分批报价 | 委派明确开放分批时，按允许短保箱数从多到少枚举。须有有效授权价、符合价格底线并要求买家明确接受短保条件 |
| 调整配送 | 已有午班能到该店、余位足够且节约金额可覆盖运费，才建议询问能否改期。买方明确申请免运且时间允许后，才计算午班零运费报价 |
| 预算 | 仅使用本轮获准共享的预算上限，未提供时不猜测该值。商家可以给出可履约报价，买方仍可能拒绝 |

示例中，6 箱鲜奶估价 RM298，早班插单预计 06:25 到店、06:30 离开，下一站 06:41 到达，比最晚承诺早 4 分钟。附带的延误与余裕数据仅供商家复核。

8 箱酸奶的 2 箱短保、6 箱长保组合，早班 RM306，午班 RM296。按相同组合比较，扣除新增履约成本的金额变化为 `(296 - 2) - (306 - 14) = 2` RM。该值仅比较两种配送方案，不计商品成本，也不代表实际利润。

商家 Agent 只能从合规候选中选择。任务管理器回写前重新计算，防止已经失效的候选进入共享结果。候选中的 `internal` 包含批次分配、车次、路线与成本，不进入买方视图或模型请求。

## 原工作台兼容接口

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

[FreshLink 计算测试](../../../src/execution/capability-engine/freshlink.test.ts)用独立内存库覆盖两区、三例、反例、预算和保质期边界、冷链条件、授权底价、免运费阈值。原工作台仍检查缺少同版批准时不会调用下单接口。结合[报价边界测试](../../../src/coordination/task-manager/quotes.test.ts)检查 5%、15% 及整数金额临界值。

```sh
node --test "src/execution/capability-engine/*.test.ts"
```

**待讨论**　接入外部商家后，如何处理报价锁定、预留库存和远端提交结果未知的情况。
