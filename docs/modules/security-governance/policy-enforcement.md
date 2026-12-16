# Policy Enforcement · 状态与金额权限

[模块手册](../README.md) / [安全与治理层](README.md) · [公开入口](../../../src/security-governance/policy-enforcement/index.ts) · [模块测试](../../../src/security-governance/policy-enforcement/index.test.ts)

## 调用与结果

`availableActions(actor, status, total?)` 为任务视图计算可用动作。`assertAction(actor, status, action, total?)` 在新写操作前使用相同规则检查权限。

| 当前状态 | 买家 | 商家 |
| --- | --- | --- |
| `escalation_suggested` | 委派、修订、取消 | 无 |
| `planning`、`planning_failed` | 修订、取消 | 无 |
| `awaiting_approval` | 修订、取消 | 批准、要求修改、拒绝 |
| `awaiting_confirmation` | 确认、修订、取消 | 无 |
| `needs_revision`、`expired`、`unavailable` | 修订、取消 | 无 |
| `completed`、`cancelled`、`declined` | 无新动作 | 无 |

## 边界与异常

上表仅适用于有效房间。房间过期或关闭后，任务历史只读，所有角色的 `availableActions` 均为空。相同请求的成功回执仍可按归属重放。

批准与确认需要已知总价。若主体设有 `maxTotal`，总价必须小于或等于上限。状态不允许返回 `409 INVALID_STATE`，额度不允许返回 `403 AMOUNT_LIMIT`。角色、版本和已完成确认的重放由 [Task Manager](../coordination/task-manager.md) 先处理。客户端提交的按钮列表不能授权。

## 验证

检查等于上限和超限时，展示的动作与写操作判定一致。买家确认与商家批准的独立额度见[业务测试](../../../test/service.test.ts)。

```sh
node --test "src/security-governance/policy-enforcement/*.test.ts"
```

**待讨论**　额度如何按商家、业务对象和委托范围生效，等待审批期间发生授权变化时如何复核。

## 回程 V1

车队 V1 使用 fleetPermission 分别核实本版人工审核权和模拟预订权。报价权不能替代二者。角色动作和写操作都检查授权，缺失或到期不得放行。见[运行与复核说明](../../economics/authorization-v1.md)。
