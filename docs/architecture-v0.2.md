# Architecture v0.2 · 六层模块化后端

2026-12-12 · 基于 v0.1 提交 `4fdeb97` · [启动与联调](../README.md) · [业务生命周期与 ADR 001–007](architecture-v0.1.md) · [对外协议](protocols.md)

后端采用模块化单体。一个 Node.js 进程承载六层、17 个模块。前五层承担业务职责，安全与治理在接入、执行和交付时生效。每个模块的目录名、公开入口和同目录测试共同确定其维护范围。点击模块名可查看实现和测试。

## 模块索引

| 层 | 模块 | 负责的决定与公开入口 |
| --- | --- | --- |
| 接入 | [Agent Gateway](../src/access/agent-gateway/) | `gateway`、`protocol` 负责同源检查、解析、路由和错误映射。REST、MCP、A2A 适配器分文件维护。 |
| 发现 | [System Card](../src/discovery/system-card/) | `agentCard` 发布可发现地址、认证方式、协议绑定和技能。 |
| 发现 | [Agent Skills](../src/discovery/agent-skills/) | `tools`、`negotiationSkill` 定义公开能力、参数和委派说明。 |
| 协同 | [Session Room](../src/coordination/session-room/) | `SessionRoom.create/resume` 管会话所有者和 24 小时有效期。 |
| 协同 | [Shared Context](../src/coordination/shared-context/) | `taskView` 将一版方案、业务事实、历史和可用操作组装为当前角色的任务视图。 |
| 协同 | [Task Manager](../src/coordination/task-manager/) | `TaskManager` 处理任务创建、委派、改版、等待、确认、取消、查询和 15 分钟报价时效。 |
| 执行 | [Capability Engine](../src/execution/capability-engine/) | `assess` 计算标准报价及例外候选。`commitOrder` 复核成交条件并调用受保护业务接口。 |
| 执行 | [Merchant Agent](../src/execution/merchant-agent/) | `proposeTerms` 在显式委派后选择可行的例外方案。当前策略优先更快的可行交期。 |
| 执行 | [Human Approver](../src/execution/human-approver/) | `reviewOutcomes`、`reviewNote` 定义审批决定、后续状态及内部备注约束。 |
| 资源 | [Open Resources](../src/resource/open-resources/) | `catalog` 形成可公开的模拟商品、库存摘要与交付选项。 |
| 资源 | [Protected Business Resources](../src/resource/protected-business-resources/) | `BusinessResources` 管库存核减、订单落库与订单标识查询。 |
| 资源 | [Memory & Logs](../src/resource/memory-logs/) | `openDatabase`、`MemoryLogs` 管数据库初始化、事务、会话、任务、版本、事件和请求回执。 |
| 安全与治理 | [AuthN / AuthZ](../src/security-governance/authn-authz/) | `authenticate`、`assertRole` 核验接入身份和角色。对象所有权在会话和数据访问时再次检查。 |
| 安全与治理 | [Policy Enforcement](../src/security-governance/policy-enforcement/) | `availableActions`、`assertAction` 共用状态与额度规则。 |
| 安全与治理 | [Privacy Protection](../src/security-governance/privacy-protection/) | `visibleEvent`、`visibleTerms` 控制内部推理、历史提案、备注和未批准报价的可见性。 |
| 安全与治理 | [Audit](../src/security-governance/audit/) | `auditEntry` 记录行为主体、请求、时间和动作。事件写入由 Memory & Logs 纳入当前事务。 |
| 安全与治理 | [Response Validation](../src/security-governance/response-validation/) | `validateTask` 核对订单、有效报价及私有字段。异常视图触发通用错误。 |

## 一笔业务如何经过各模块

```mermaid
flowchart TD
  Client["Personal Agent / 工作台"] --> G["Agent Gateway"]
  G --> D["System Card 与 Agent Skills"]
  G --> T["Task Manager"]
  T --> S["Session Room"]
  T -->|询价与复核| E["Capability Engine"]
  E --> O["Open Resources"]
  T -->|显式委派及可行候选| M["Merchant Agent"]
  T -->|审批决定| H["Human Approver"]
  E -->|提交| B["Protected Business Resources"]
  T --> L["Memory & Logs"]
  T --> V["Shared Context"]
  V -->|角色视图| G
  A["AuthN / AuthZ"] -.-> G
  P["Policy Enforcement"] -.-> T
  P -.-> V
  R["Privacy Protection 与 Response Validation"] -.-> V
  U["Audit"] -.-> T
```

1. 个人代理读取公开卡片，创建会话，再通过 MCP 发起标准询价。网关核验身份，Task Manager 取得会话，Capability Engine 计算报价和候选。需要例外时返回升级建议。
2. 买家明确委派后，Task Manager 沿用任务标识，建立新版方案。Merchant Agent 在候选中选择交期。需要审批时任务保存在等待状态，商家可从工作台读取内部依据。
3. 商家批准只对当前版本有效。用户确认时重新核验权限、版本、时效、报价、审批和库存。一次写事务覆盖订单、库存、任务状态、审计和请求回执。
4. Shared Context 在返回时按角色生成视图，经隐私过滤和响应校验后交给调用方。超时重试按原请求回执读取当前结果。

## 单模块迭代

例如，修改例外方案的选择偏好时，主责模块是执行层 / Merchant Agent。可用候选和可否成交由 Capability Engine 决定。更改授权额度判定时，主责模块则是安全与治理 / Policy Enforcement。

```sh
node --test "src/execution/merchant-agent/*.test.ts"
node --test "src/security-governance/policy-enforcement/*.test.ts"
node --test test/http.test.ts
npm run check
```

单模块测试和 `npm test` 只用 Node.js。首次做类型及架构检查请先运行 `npm ci`。`npm run check:architecture` 使用 TypeScript 解析源码的导入关系，检查模块入口、测试位置、依赖方向和循环依赖。允许的依赖集中列于[边界测试](../test/architecture.ts)。[协作约定](../AGENTS.md)记录后续讨论和交付方式。

## 决策记录

### ADR 008 · 用模块边界约束依赖

每个模块通过 `index.ts` 公开能力，内部可按协议或职责分文件。共享请求、方案、事件和视图结构位于 [contracts.ts](../src/contracts.ts)。[main.ts](../src/main.ts) 组装网关、任务管理器和共用同一数据库连接的资源模块。模块级测试靠近实现，跨模块流程继续在 [test/](../test/) 维护。这允许独立验证模块并保留本地事务的一致性。

### ADR 009 · 分开计算可行条件、选择方案和授权执行

标准询价和最终提交直接调用确定性能力。只有显式委派会触发商家代理。确认时由能力引擎根据当前事实核验已选方案，并检查相同版本的审批。这样调整协商偏好时，标准请求和已确认方案的执行路径均有独立的测试边界。

### ADR 010 · 对外契约与内部架构分别管理

本轮工程版本为 0.2.0，保留 v0.1 的 HTTP 路径、响应字段、Agent Card 和 MCP 服务标识 0.1.0、A2A 1.0 与 MCP 2025-11-25 子集。SQLite 继续使用 schema 1，沿用原有数据库位置和请求指纹。仓库内直接导入旧平铺源码的脚本需改用上表中的模块入口。运行、协议范围和产品限制见[项目说明](../README.md)。

## 本轮验证

- 17 个模块分别运行成功。严格类型检查、27 项模块测试、15 项集成测试及 2 项架构检查全部通过。正式工作台可读取原数据。在独立内存库中用 Chromium 验证了直接委派后批准下单，以及从标准询价升级、要求修改、重新报价后下单两条流程。
- 对照 `4fdeb97` 的规划器，覆盖两种路径、不同数量、库存、交付期限和折扣边界，7,440 组输入的完整方案对象逐项一致。
- 用旧代码生成独立 SQLite 样本，包含待审批、待确认和已成交任务。新版恢复双方视图，重放已有请求和确认，拒绝过期版本审批，继续完成两笔待办。余量从 90 降到 70，完整性及外键检查通过。
- 在临时端口核对发现卡和 7 个 MCP 工具。对照卡片时只归一化运行端口。原有 23 个测试用例保留，测试入口已按模块重排。
