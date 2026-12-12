# 06 · 安全与治理层

[模块手册](../README.md) · [系统调用图](../../architecture/v0.2.md) · [本层源码](../../../src/security-governance/)

安全与治理贯穿前五层。身份、操作许可、字段披露、审计和交付校验分别有独立入口。每项检查都要在拥有相关信息的位置执行。

| 模块 | 公开入口与职责 |
| --- | --- |
| [AuthN / AuthZ](authn-authz.md) | `authenticate`、`assertRole` 核验接入身份和角色。对象所有权在会话和数据访问时再次检查。 |
| [Policy Enforcement](policy-enforcement.md) | `availableActions`、`assertAction` 共用状态与额度规则。 |
| [Privacy Protection](privacy-protection.md) | `visibleEvent`、`visibleTerms` 控制内部推理、历史提案、备注和未批准报价的可见性。 |
| [Audit](audit.md) | `auditEntry` 记录行为主体、请求、时间和动作。事件写入由 Memory & Logs 纳入当前事务。 |
| [Response Validation](response-validation.md) | `validateTask` 核对订单、有效报价及私有字段。异常视图触发通用错误。 |

## 一次审批有哪些检查

1. [网关](../access/agent-gateway.md)从请求头取得商家身份。协同层检查角色、任务归属和当前版本。
2. Policy Enforcement 确认状态与批准额度。Task Manager 将决定与 Audit 生成的事件写入同一事务。
3. [Shared Context](../coordination/shared-context.md)按身份选择字段和可执行动作。Response Validation 在任务返回前检查私有信息与成交条件。

当前各治理模块均不直接读写数据库。会话所有权、任务查询范围和审批事件持久化由协同层与资源层共同落实。
