# 六层模块手册

[文档导航](../README.md) · [系统调用图](../architecture/v0.2.md) · [公共数据类型](../../src/contracts.ts) · [依赖检查](../../test/architecture.ts)

每页对应一个 `src/<layer>/<module>/` 目录。阅读接口时以模块的 `index.ts` 为准。下表最后一列给出常见问题的查阅起点。

[回程控制台](../../console/README.md)由接入层 / Agent Gateway 同源托管，货主列表和车队列表沿用协同层的身份过滤及角色视图。苹果回程运输场景可查阅[运行步骤、接口与职责分工](../backhaul.md)和[架构决定 ADR 015](../decisions/v0.2.md#adr-015)。

合成订单见[双端入口](../scenarios.md)。按日市场和共享订单由 [Open Resources](resource/open-resources.md) 提供，车队文件由 [Protected Business Resources](resource/protected-business-resources.md) 加载。外部 [货主客户端](../../clients/shipper/index.ts) 在商家 17 个模块以外，独立测试与类型检查。

| 层级 | 模块文档 | 排查问题 |
| --- | --- | --- |
| [01 接入层](access/README.md) | [Agent Gateway](access/agent-gateway.md) | 客户端如何把请求交给后端？ |
| [02 发现层](discovery/README.md) | [System Card](discovery/system-card.md) · [Agent Skills](discovery/agent-skills.md) | 外部 Agent 能发现哪些能力？ |
| [03 协同层](coordination/README.md) | [Session Room](coordination/session-room.md) · [Shared Context](coordination/shared-context.md) · [Task Manager](coordination/task-manager.md) | 如何找回或关闭会话、恢复历史需求、跨协议续办及处理异步任务？ |
| [04 执行层](execution/README.md) | [Capability Engine](execution/capability-engine.md) · [Merchant Agent](execution/merchant-agent.md) · [Human Approver](execution/human-approver.md) | 谁算价、谁选方案、谁批准？ |
| [05 资源层](resource/README.md) | [Open Resources](resource/open-resources.md) · [Protected Business Resources](resource/protected-business-resources.md) · [Memory & Logs](resource/memory-logs.md) | 怎样核实库存、订单和历史记录？ |
| [06 安全与治理层](security-governance/README.md) | [AuthN / AuthZ](security-governance/authn-authz.md) · [Policy Enforcement](security-governance/policy-enforcement.md) · [Privacy Protection](security-governance/privacy-protection.md) · [Audit](security-governance/audit.md) · [Response Validation](security-governance/response-validation.md) | 谁能操作、能看什么、如何追溯？ |

公网评委演示使用[接入层 / Agent Gateway](access/agent-gateway.md#public-demo) 为每次访问分配独立模拟环境。[ADR 020](../decisions/v0.2.md#adr-020) 记录与本机模式的区别。

## 按业务问题查找

| 现象 | 先查 | 再查 |
| --- | --- | --- |
| 能读卡片，调用工具却失败 | [公开发现和认证范围](access/agent-gateway.md) | [身份映射](security-governance/authn-authz.md) |
| 有例外方案却没进入审批 | [标准询价与委派](coordination/task-manager.md) | [候选选择](execution/merchant-agent.md) |
| 回程建议比当前报价便宜，如何采纳 | [回程协商策略和回退](execution/merchant-agent.md) | [月台承诺与候选复核](execution/capability-engine.md) |
| 回程报价还在评估或想核对上轮让价 | [异步规划与恢复](coordination/task-manager.md) | [前 8 轮谈判记忆](coordination/shared-context.md) |
| 同价同交期的服务变更后无法批准或下单 | [候选标识与条件复核](execution/capability-engine.md) | [核对报价和审批事件](resource/memory-logs.md) |
| 商家已批准，买家看不到确认按钮 | [任务版本与有效期](coordination/task-manager.md) | [角色与金额上限](security-governance/policy-enforcement.md) |
| 买家视图里出现商家备注 | [事件字段过滤](security-governance/privacy-protection.md) | [响应校验](security-governance/response-validation.md) |
| 重试后看到的状态变了 | [请求回执](resource/memory-logs.md) | [当前任务视图](coordination/shared-context.md) |
| 确认后需要查证是否成交 | [订单记录](resource/protected-business-resources.md) | [审核和执行事件](security-governance/audit.md) |

[回程 V1 的确认与恢复](../economics/authorization-v1.md)由货主本机服务、任务管理、身份与权限检查及本地审批记录共同完成。见 [ADR 022](../decisions/v0.2.md#adr-022)。

[05 回程协商](../economics/negotiation-v1.md)在既有双端入口上选择合法下一步。对外仍用原协议，双方内部理由分开保留。见 [ADR 023](../decisions/v0.2.md#adr-023)。

[06 双进程](../economics/a2a-v1.md)复用既有 HTTP 任务。网关绑定内存实例，任务管理和回执存储按主体拦截重复写入。见 [ADR 024](../decisions/v0.2.md#adr-024)。

## 验证范围

模块页的命令从仓库根目录运行。涉及多个模块时，按行为补跑[协议接力](../../test/http.test.ts)、[业务生命周期](../../test/service.test.ts)或[并发与回滚](../../test/persistence.test.ts)。首次运行完整检查前先执行 `npm ci`，之后运行 `npm run check`。模块间只通过公开入口引用，允许的依赖以 [test/architecture.ts](../../test/architecture.ts) 为准。
