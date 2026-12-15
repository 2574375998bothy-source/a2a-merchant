# Shared Context · 跨轮次需求与角色视图

[模块手册](../README.md) / [协同层](README.md) · [公开入口](../../../src/coordination/shared-context/index.ts) · [模块测试](../../../src/coordination/shared-context/index.test.ts)

## 调用与结果

[Task Manager](task-manager.md) 先核验任务归属与版本，再交给本模块组装上下文。历史按同一任务的审计顺序传入，不能拼接同一房间的其他任务。字段定义见[公共契约](../../../src/contracts.ts)。

| 入口 | 调用时机 | 结果 |
| --- | --- | --- |
| `backhaulView` | 回程报价、审核与查询 | 原报价仍处于初始状态时展示 `advice`。审批、失效或结束后隐藏旧建议。仅车队可见 `internal.decision`，候选标识不交付给任一角色 |
| `mergeDemand(previous, patch)` | 修改需求 | 仅替换本轮提交且已校验的字段，生成一份新的完整需求。首轮仍须给齐三个字段 |
| `taskView(actor, record, history, readOnly)` | 读取任务或房间 | 按角色给出任务、当前需求、事件、可用动作和允许显示的条款。只读时动作列表为空 |
| `buildContext(record, history, catalog)` | 异步决策前 | 生成单任务的 `DecisionContext` 副本，供商家内部规划使用 |

## 如何核对一次修改

例如第 1 版询价 8 件、预算 800 元、交期 3 天。第 2 版委派协商，需求不变。第 3 版只提交 `maxDays: 2`，数量和预算沿用第 2 版。双方在第 3 版 `revise` 事件看到 `changes.maxDays` 为 `{ "from": 3, "to": 2 }`。将交期改回 3 天也会新增版本。当前样例的三个字段都必填，不能用空值撤掉约束。缺少相邻版本时不会推测差异。

## 商家规划输入

修订可通过 `restoreVersion` 选取同一任务的历史需求。Task Manager 验证历史版本后重新评估，Shared Context 按相邻版本计算变化。新事件附带当时记录的 `status`。首个事件的 `elapsedMs` 为 0，后续事件为相对于上个事件的毫秒差。时钟回退时省略无效间隔，旧库缺失的事件状态不作猜测。

| 范围 | 可用字段 |
| --- | --- |
| `public` | 公开目录中的品名、公开库存、交付天数和单价 |
| `shared` | 当前版本、需求、办理路径和最近 8 版需求及变化，包含当前版本 |
| `merchant` | 标准评估给出的目录总价和折扣比例 |

8 版是当前规划输入的长度上限，便于控制一次调用的数据量，后续可结合比赛样本调整。角色视图和审计记录保留完整历史。规划输入排除身份、任务标识、审批备注、推理说明、调用用量及原始事件。不得将其中的商家字段直接返回给买家。

## 边界与异常

该模块按请求计算视图，不另存上下文副本。[Privacy Protection](../security-governance/privacy-protection.md) 过滤事件和条款，[Policy Enforcement](../security-governance/policy-enforcement.md) 计算动作，[Response Validation](../security-governance/response-validation.md) 在交付前检查结果。校验失败抛出 `500 INTERNAL`，不会退回原始记录。

## 验证

检查多轮继承与回改、只读视图、不同身份的历史可见性、规划输入上限和损坏快照的拒绝行为。

```sh
node --test "src/coordination/shared-context/*.test.ts"
```

**待讨论**　如果加入多方协作，哪些字段可以写回共享上下文，如何记录来源与版本。
