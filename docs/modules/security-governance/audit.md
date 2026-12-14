# Audit · 行为主体与事件归属

[模块手册](../README.md) / [安全与治理层](README.md) · [公开入口](../../../src/security-governance/audit/index.ts) · [模块测试](../../../src/security-governance/audit/index.test.ts)

## 调用与结果

`auditEntry(type, label, principal, requestId, at, note?)` 生成 `AuditWrite`。`actor` 是展示名称，`principal` 记录实际主体标识。空备注写为 `null`。[Task Manager](../coordination/task-manager.md) 传入任务 ID 与版本，由 [Memory & Logs](../resource/memory-logs.md) 保存事件。

## 边界与异常

异步规划事件以 `planning_` 开头。其主体为 `planner`，一次执行使用一次领取标识关联开始与结束。审批、重试和取消事件沿用任务版本。记录事件时保存当前任务状态，模型异常只保留分类，不写入外部错误原文。

买家确认时，`confirm` 归属个人代理，随后的 `ordered` 或 `unavailable` 归属业务系统，主体为 `inventory`。两条事件可共用请求 ID。订单插入异常时同一事务中的事件一起回滚。审批备注通过[隐私过滤](privacy-protection.md)控制披露。

## 验证

验证确认动作和库存结果具有不同主体。结合[回滚测试](../../../test/persistence.test.ts)检查订单写入失败后没有残留的确认事件。

```sh
node --test "src/security-governance/audit/*.test.ts"
```

**待讨论**　如何关联一次业务重试涉及的多次 HTTP 调用，以及审计记录的查询授权和保留期限。
