# Merchant Agent · 回程协商建议与商品委派

[模块手册](../README.md) / [执行层](README.md) · [公开入口](../../../src/execution/merchant-agent/index.ts) · [模块测试](../../../src/execution/merchant-agent/index.test.ts)

## 回程协商

[proposeBackhaul(assessment, agent)](../../../src/execution/merchant-agent/backhaul.ts) 接收 [Capability Engine](capability-engine.md) 的本轮评估，保留当前报价、候选标识和审批要求，另附一条 `advice`。该建议不改变 `availableActions`。只有货主提交新的 `revise` 才能采纳另一组条款。

| 条件 | 默认动作 | 业务含义 |
| --- | --- | --- |
| 未出价且有更便宜的月台方案 | `alternative` | 优先建议预约月台，尽量少增加承诺 |
| 出价低于当前基础运费，承诺更严格的月台条件后可满足 | `conditional_concession` | 提出满足出价的替代条件 |
| 出价仍无法满足 | `counter_offer` | 按当前条件还价 |
| 已满足出价，同时需要司机协助，且有更低的总价上限 | `alternative` | 保留协助要求，建议调整月台 |
| 其他可满足出价的情况 | `accept` | 条款可以送审，仍需车队批准 |
| 未出价且无更优替代方案 | `clarify` | 提示货主补充出价 |
| 调度未核实或班次被占用 | `escalate` 或 `reject` | 规则直接返回不可用，跳过模型，不产生审批或预订 |

### 模拟模型边界

- `createBackhaul(db, { agent: 'mock' })` 默认使用[本地模拟模型](../../../src/execution/merchant-agent/provider.ts)。`agent: 'rules'` 只按原条件建议送审或还价。两个模式均不联网，不需要模型密钥。
- `backhaulModelInput` 提供当前版本、出价、当前选项、可选的月台方案和[最近 8 轮记录](../coordination/shared-context.md)。每个选项包含候选标识、月台、司机协助和公开费用。模型拿到独立副本，不接收底价、成本、订单、凭证、审批备注或货主预算。
- 模拟模型会跳过相同条件下已给过的同价月台建议。连续三次按灵活到仓、自行卸货且不出价询问，将依次得到预约月台、保证月台、补充出价三种建议。修改出价后重新比较。历史批准不会自动生效。
- 返回值为最多 512 个字符的 JSON 字符串，仅允许 `action` 和 `candidateId`。动作必须匹配候选类别与出价条件。程序从原候选重新读取条款和金额并生成文案。模型没有自填价格、承诺月台、批准或下单的入口。
- 格式或决策无效直接回退，异步调用异常和超时在重试耗尽后回退。车队从 `internal.decision` 查看动作、来源和可选的回退类别 `invalid_output`、`provider_error` 或 `timeout`。原始应答和异常文本不入库。
- 异步模式由 [Task Manager](../coordination/task-manager.md) 在事务外执行 `planning.decide(input, signal)`，再调用 `resolveBackhaul` 对照最新候选校验输出。兼容模式可注入同步的 `BackhaulProvider.decide(input)`，只适合快速且无副作用的本地模拟。

## 通用商品委派

`proposeTerms(assessment)` 接收 [Capability Engine](capability-engine.md) 计算的 `Assessment`。没有例外候选时原样返回 `standard`。[同步委派](../../../src/coordination/task-manager/quotes.ts)传入全部可行候选，由本模块选出交期最短的一项。[异步规划](../../../src/coordination/task-manager/planner.ts)只传入选择器选中且通过复核的候选。

选定后，方案进入 `awaiting_approval`，内部快照保留候选的 `selection`。商家看到的审批说明使用与 `offer` 相同的总价和交期，并保留能力引擎给出的折扣审批依据。例如，1 天和 3 天均可行时，若选择器选中 3 天，说明会写明“拟报价 940 元，3 天交付”。当可行例外里有同价同交期的服务时，说明还会列出选中的服务名称。

## 边界与异常

通用商品使用确定性规则，模型调用和 Token 计数均为零。模块不保存任务，不修改用户约束，也没有审批或写订单的权限。买家在商家批准前看不到商品特批报价。确认时由能力引擎复核已选条款，无需再次选择方案。

## 验证

输入多项不同交期的候选，核对结果为最快可行方案且仍需审批。对照[执行层示例](README.md)，检查标准路径只建议升级。

```sh
node --test "src/execution/merchant-agent/*.test.ts"
node --test test/backhaul-agent.test.ts
```

回程场景的[模块测试](../../../src/execution/merchant-agent/backhaul.test.ts)覆盖策略、输入隔离和异常回退。[跨模块测试](../../../test/backhaul-agent.test.ts)覆盖建议、权限、重放与审批绑定。

## 显式协商模式

[05](../../economics/negotiation-v1.md) 使用 `negotiationProvider`。单步函数 `fleetStep` 仅接收已核价候选与公开历史，返回动作、内部候选标识和本方理由。规划器仍在写回时复核，只有已验证的建议能进入公开视图。车队私有 `internal.decision` 记录来源 `negotiation` 和理由。报价、审核及预订权限彼此独立。
