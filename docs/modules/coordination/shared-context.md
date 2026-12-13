# Shared Context · 按角色组装任务视图

[模块手册](../README.md) / [协同层](README.md) · [公开入口](../../../src/coordination/shared-context/index.ts) · [模块测试](../../../src/coordination/shared-context/index.test.ts)

## FreshLink 区域仓

`freshView` 组装同一任务的买家和商家视图。只挑选事件类型、时间、版本、显示身份和公开标签。商品行列明箱数、单价和到货保质期。待审批时买家仅见估价，商家可见候选、批次分配和路线核算。所有入口共用此视图。

相关验证见[协议联调测试](../../../test/freshlink-http.test.ts)和[协商并发测试](../../../src/coordination/task-manager/freshlink.test.ts)。

## 原工作台的调用与结果

`taskView(actor, record, history)` 将内部 `RecordState` 与审计历史组装为 `Task`。输入须由 [Task Manager](task-manager.md) 先检查任务归属。输出列出标识、版本、状态、需求、办理路径、事件、可执行动作和允许显示的报价或订单。字段定义见[公共契约](../../../src/contracts.ts)。

## 边界与异常

该模块按请求计算视图，不另存上下文副本。[Privacy Protection](../security-governance/privacy-protection.md) 过滤事件和条款，[Policy Enforcement](../security-governance/policy-enforcement.md) 计算动作，[Response Validation](../security-governance/response-validation.md) 在交付前检查结果。校验失败抛出 `500 INTERNAL`，不会退回原始记录。

## 验证

对同一份待审方案分别生成商家与买家视图。检查商家可见内部信息、买家看不到未批准报价，原始历史不被修改。

```sh
node --test "src/coordination/shared-context/*.test.ts"
```

**待讨论**　如果加入多方协作，哪些字段可以写回共享上下文，如何记录来源与版本。
