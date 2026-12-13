# Policy Enforcement · 状态与金额权限

[模块手册](../README.md) / [安全与治理层](README.md) · [公开入口](../../../src/security-governance/policy-enforcement/index.ts) · [模块测试](../../../src/security-governance/policy-enforcement/index.test.ts)

## FreshLink 区域仓

`freshActions` 为有效的标准任务提供委派和取消，即使标准报价可行，买家也可因尚未共享的约束主动协商。委派后仅能修订和取消。商家查询方、已取消或过期任务无操作。此服务不提供批准、确认或下单动作。

相关验证见[协议联调测试](../../../test/freshlink-http.test.ts)和[协商并发测试](../../../src/coordination/task-manager/freshlink.test.ts)。

## 原工作台的调用与结果

`availableActions(actor, status, total?)` 为任务视图计算可用动作。`assertAction(actor, status, action, total?)` 在新写操作前使用相同规则检查权限。

| 当前状态 | 买家 | 商家 |
| --- | --- | --- |
| `escalation_suggested` | 委派、修订、取消 | 无 |
| `awaiting_approval` | 修订、取消 | 批准、要求修改、拒绝 |
| `awaiting_confirmation` | 确认、修订、取消 | 无 |
| `needs_revision`、`expired`、`unavailable` | 修订、取消 | 无 |
| `completed`、`cancelled`、`declined` | 无新动作 | 无 |

## 边界与异常

批准与确认需要已知总价。若主体设有 `maxTotal`，总价必须小于或等于上限。状态不允许返回 `409 INVALID_STATE`，额度不允许返回 `403 AMOUNT_LIMIT`。角色、版本和已完成确认的重放由 [Task Manager](../coordination/task-manager.md) 先处理。客户端提交的按钮列表不能授权。

## 验证

检查等于上限和超限时，展示的动作与写操作判定一致。买家确认与商家批准的独立额度见[业务测试](../../../test/service.test.ts)。

```sh
node --test "src/security-governance/policy-enforcement/*.test.ts"
```

**待讨论**　额度如何按商家、业务对象和委托范围生效，等待审批期间发生授权变化时如何复核。
