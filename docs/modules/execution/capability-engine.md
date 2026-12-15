# Capability Engine · 评估候选、计算报价与复核订单

[模块手册](../README.md) / [执行层](README.md) · [公开入口](../../../src/execution/capability-engine/index.ts) · [模块测试](../../../src/execution/capability-engine/index.test.ts)

## 候选与约束

[evaluateCandidates(inputs)](../../../src/execution/capability-engine/evaluation.ts) 接收一组业务候选。每项提供资源标识 `resourceId`、属性 `attributes`、业务条款 `terms` 和尚未满足的约束 `constraints`。属性值为字符串，条款值为字符串或有限数字。业务模块负责算价并提供条件，评估器按下表从上到下判定。所有条件都留在内部评估结果中。

| 条件 | 模拟商品示例 | 候选结果 |
| --- | --- | --- |
| 硬性限制 `hard` | 库存不足、价格低于底线 | `blocked`，不能审批放行 |
| 需协商 `negotiable` | 需要放宽交期或提高预算 | `needs_revision`，须先修订再评估 |
| 需审批 `approval` | 降幅超过 5% 且不超过 15% | `approval`，可作为委派候选 |
| 没有以上限制 | 目录价或可自动优惠 | `standard`，可参加标准报价选择 |

例如，用户的预算低于最低可接受报价时，该候选同时记录价格底线和提高预算两项条件。本轮候选被排除，买家可以提高预算后再询价。

## 冷链回程候选

合成模式按 `BackhaulPricing.scenario` 提供班次、箱数、月台折扣和等候封顶。`FleetPricing` 支持合成十进制经营输入及原版整数美分参数。两种模式共用一个核价过程，分段油耗保留分数，最低价向上到美分，内部展示的成本另行取整。见[参数和精度示例](../../scenarios.md)。

[assessBackhaul(data, fleet, terms, available, expiresAt)](../../../src/execution/capability-engine/backhaul.ts) 沿用 `backhaulPlan` 的核价规则。返回的 `plan` 保留货主本次提交的月台、协助要求和出价所对应的报价。`candidates` 里只有这组条款可以提交车队审批。其他候选需要货主进一步承诺月台条件，并通过 `revise` 生成新版本。

| 货主本轮承诺 | 当前候选 `approval` | 需另行承诺的候选 `needs_revision` |
| --- | --- | --- |
| 灵活到仓 | 灵活到仓 | 预约月台、保证月台 |
| 预约月台 | 预约月台 | 保证月台 |
| 保证月台 | 保证月台 | 无 |

所有候选都保留司机协助要求和本轮有效期。附条件方案的建议出价取该月台最大允许让价后的运费和车队核算底价中的较大值。每个候选都重新核算费用上限和车队内部收益。即使货主没有出价，也可以收到建议。重新提交后以当时的资源条件为准。班次已预订或调度未核实时，候选为空，`blockedBy` 分别为 `run_taken` 或 `unverified`。

`isBackhaulTerms` 校验月台、司机协助和可选的正整数美分出价，并拒绝其他字段。该校验也适用于重算时读取的历史条款。

候选标识绑定班次、月台、司机协助、出价、完整报价及约束。到期时间另行校验。即使总价相同，货主作出新的月台承诺后，待审批报价也会获得与原建议不同的标识。`validateBackhaulQuote(proposal, live)` 在批准和预订前核对唯一可审批候选、条款、完整报价和标识，失败时返回 `409 REQUOTE_REQUIRED`。只有未记录 `selection` 的旧报价可在其余条件均匹配时返回空标识，Task Manager 还须核对报价与批准事件。

## 模拟商品报价

[assess(demand, stock, options?)](../../../src/execution/capability-engine/pricing.ts) 默认读取[模拟商品目录](../resource/open-resources.md)。返回的 `Assessment` 含全部评估结果 `candidates`、标准方案 `standard` 和可交给商家选择的 `exceptions`。折扣等级用整数金额比较，显示百分比只用于解释。

| 条件 | 结果 |
| --- | --- |
| 数量超过当前库存或目录为空 | `unavailable`，无可选方案 |
| 期限内存在目录价或降幅不超过 5% 的选项 | 优先目录价，同档选最快，进入 `awaiting_confirmation` |
| 仅存在降幅大于 5% 且不超过 15% 的可行选项 | `escalation_suggested`，候选供委派路径选择 |
| 其他情况 | `needs_revision`，给出调整建议 |

## 选定、审批与确认

1. 评估器用 SHA-256 根据资源标识、属性、条款和条件生成 `candidateId`。相同输入在重排或重启后保持一致。完全重复的候选会报错。余量变化只要仍能履约，就不改变标识。
2. 标准报价和委派报价都在 `plan.selection` 保存候选标识、资源标识和属性。公开 `offer` 和任务历史不包含这些字段。异步回写通过 `findException` 按原标识从最新可行例外中取回方案。
3. 商家批准前，`validateApproval` 重算候选并核验条款。买家确认时，`commitOrder` 再次核验。标准报价仍须是当前选中的标准方案。例外报价须有对应任务、版本和候选的批准记录。最后调用 `placeOrder` 在同一事务内扣减库存并写订单。

## 边界与异常

[Task Manager](../coordination/task-manager.md) 在批准和确认前独立核对[首次报价事件](../resource/memory-logs.md)的候选标识。相同价格与交期不能替代已选服务。旧版没有 `selection` 的报价仅在原模拟商品服务可唯一匹配时继续办理。缺少审批、标识不符、条款变化或实际扣减失败触发 `409 INVALID_STATE`。确认时库存不足或目录为空则返回 `unavailable`，不产生订单。

## 验证

结合[候选测试](../../../src/execution/capability-engine/evaluation.test.ts)、[报价边界测试](../../../src/coordination/task-manager/quotes.test.ts)和[跨模块回归](../../../test/candidate-lifecycle.test.ts)核对条件优先级、同价同交期换选和审批一致性。

```sh
node --test "src/execution/capability-engine/*.test.ts"
node --test test/candidate-lifecycle.test.ts
node --test test/backhaul.test.ts
```

**待讨论**　接入外部商家后，如何处理报价锁定、预留库存和远端提交结果未知的情况。
