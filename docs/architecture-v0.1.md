# Architecture v0.1 · 2026-12-12

本页记录首版决策，以下源码链接指向重构后的对应模块。[Architecture v0.2](architecture-v0.2.md) 记录当前工程结构。

[产品目标](../PROJECT.md) · [五层职责](backend-architecture.md) · [协议接入](protocols.md) · [运行入口](../README.md)

当前实验要回答一个问题。个人代理从标准询价转入例外协商，等待商家决定，再换一个入口确认时，系统能否保证双方看到的条款、商家批准的版本和最终生效的订单一致？

## 运行边界

单商家、本机、模拟商品和库存。用可重复的结构化需求模拟个人代理的决策输入。商家侧目前由确定性规划器在有限选项中选择报价。报价策略、金额和时效是可调整的实验参数，具体行业和真实交易方式仍待评审。

```mermaid
flowchart LR
    Buyer["个人代理"] --> MCP["MCP 工具"]
    Buyer --> A2A["A2A 消息与任务"]
    Operator["工作台 · 商家与测试买家"] --> REST["本地 HTTP API"]
    MCP & A2A & REST --> Service["Merchant · 身份范围、命令与状态迁移"]
    Service --> Planner["规划器 · 比较价格、时限、审批权限"]
    Service --> Ledger["Ledger · 方案、角色视图、订单与审计"]
    Ledger --> DB[("SQLite")]
```

| 概念 | 本轮落点 | 约束 |
| --- | --- | --- |
| Gateway / System Card / Skills | [HTTP 网关](../src/access/agent-gateway/index.ts)、[协议适配器](../src/access/agent-gateway/protocols.ts)、目录和工具说明 | 公开发现，操作按身份进入同一应用服务。 |
| Session Room / Shared Context | rooms、按权限投影的任务集合和带版本事件 | 会话组织多笔业务。买家只能访问自己的任务。审批备注和商家推理依据只对商家可见。 |
| Task Manager | [Merchant](../src/coordination/task-manager/index.ts) 持有命令和状态规则 | 以数据库记录跨请求等待。调用者按任务查询进度，审批和确认可在重启后继续。 |
| Capability Engine / Merchant Agent | [订单写入](../src/resource/protected-business-resources/index.ts) 与[报价规划](../src/coordination/task-manager/quotes.ts) | 两种入口共用报价校验和提交操作。商家代理目前可比较选项、提议调整需求和请求例外审批。 |
| 受保护资源 / 审计 | [数据库](../src/resource/memory-logs/database.ts) 中的库存、订单、版本快照、事件、请求回执 | 订单记录是成交依据。用任务、版本、请求和操作者定位历史。 |

## 生命周期

```mermaid
stateDiagram-v2
  [*] --> Evaluate
  Evaluate --> escalation_suggested: 标准路径遇到可商议例外
  escalation_suggested --> Evaluate: 显式委派并创建新版
  Evaluate --> awaiting_approval: 委派且需要人工判断
  Evaluate --> awaiting_confirmation: 常规权限内
  Evaluate --> needs_revision: 条件不可行
  Evaluate --> unavailable: 缺货
  awaiting_approval --> awaiting_confirmation: 批准本版
  awaiting_approval --> declined: 拒绝
  awaiting_approval --> needs_revision: 要求重新报价
  awaiting_approval --> expired: 到期
  awaiting_confirmation --> expired: 到期
  awaiting_confirmation --> completed: 用户确认且业务写入成功
  awaiting_confirmation --> unavailable: 确认时库存不足
  needs_revision --> Evaluate: 新版需求
  expired --> Evaluate: 重新询价
  unavailable --> Evaluate: 新版需求
```

图中 Evaluate 只表示一次计算。所有未结束任务均可取消或提交新版需求。completed、cancelled 和 declined 是终态。报价过期由读取或操作时的服务器时间判定。会话到期后拒绝新任务和会话恢复，已有任务按独立权限继续查询和处理。

### 一笔可复现实验

1. 买家提交 10 件、总预算 900 元、最迟 3 天。标准路径只返回升级建议。
2. 买家主动委派，任务沿用原标识并创建新版。商家看到 3 天、目录总价 1,000 元、拟报价 900 元和 10% 折扣。买家在批准前只能看到审核进度。
3. 商家批准后买家可见有效报价。批准本身不占用库存。此时若买家将预算改为 910 元，新版需要重新审批。旧版确认请求会得到 STALE_VERSION。
4. 买家确认，系统核对当前版本、授权额度、有效期、报价策略及库存。写入成功后，买家拿到可重复查询的订单标识。库存已不足时返回 unavailable，保留确认和缺货记录。

## 架构决策记录

以下决定适用于 v0.1。修改时在本节追加日期、依据和替代关系。

### ADR 001 · 模块化单体与本地事务

**采用** Node.js 24.12+ 直接运行可擦除类型的 TypeScript，单独使用 tsc 做严格检查。SQLite 通过内置 node:sqlite 访问。运行服务无需下载运行时依赖，便于在比赛机器上重现。Node 24.14.0 仍会提示 SQLite 处于实验阶段。同步访问会占用事件循环，工作台全量读取适合小数据量。跨主机部署或大量并发写入时，先测量等待时间，再评估独立数据库和分页。

**依据** [Node TypeScript](https://nodejs.org/docs/latest-v24.x/api/typescript.html) · [DatabaseSync](https://nodejs.org/api/sqlite.html) · [SQLite WAL](https://www.sqlite.org/wal.html)

### ADR 002 · 每版方案可追溯，批准和生效分开

**采用** 每个任务持有当前版本号，proposals 保存逐版需求、路径、计划、时效。任务状态和决定单独记录。委派和改价创建新版本，原审批只适用于当时版本。报价从生成起有效 15 分钟。订单按任务唯一。库存承诺以业务写入为界。

**原因** 等待期间需求和库存都可能变化。保存快照能查清批准时的条款。版本检查阻止延迟到达的旧操作。后续若商家需要锁量，需先讨论预留期限、释放和失败补偿，再接入可核验的预留凭据。

### ADR 003 · 入口共享命令，显式交接

**采用** 标准询价也生成可查询的业务记录，调用者明确选择委派后才进入例外流程。跨入口共用任务标识、版本与请求回执。会话有效 24 小时，查询任务按所有者重新鉴权。人工等待通过持久状态和查询实现。协议的使用范围见[协议说明](protocols.md)。

**原因** 调用者能在同一业务上换入口，审批者可追溯此前经过。代价是标准询价也有写入成本。单纯查询目录保持无状态。接入耗时模型时，应先保存任务，再在事务外执行，回写前检查版本和取消状态。

### ADR 004 · 可重复的受约束规划

**试行** 单一模拟商品，数量 1 至 100，总预算 1 至 1,000,000 元，最迟交付 1 至 30 天。1、3、5 天的单价为 110、100、95 元。在期限内先考虑目录价，再考虑自动降价至多 5%，随后是需要审批的至多 15%。同级优先更快。按整数金额判断边界。条件不可行时建议放宽时限、减少数量或调整预算。规划器不自行改变用户约束。

**取舍** 该顺序倾向减少折扣与人工介入，仍需评估是否符合商家和用户对速度的偏好。成交价会受买家披露的预算影响，个人代理应提交愿意向商家披露的询价条件。商家授权和用户确认始终由服务核验。模型调用和 Token 用量均为零。后续可以在相同输入集上比较其他规划器的可行率、人工介入率和成本。

### ADR 005 · 请求重放与部分失败

**采用** 每次变更在 BEGIN IMMEDIATE 事务中按角色、主体、动作和 requestId 查回执。规范化参数不一致返回 409。相同参数重试读取同一记录的最新授权视图。完成后即便换请求标识重复确认，仍返回原订单。确认、扣库存、写订单、事件和回执同事务提交。

**边界** 当前库存与订单在同一数据库。真实商家接口若出现超时，应将业务操作标识持久化、查明远端结果并对账，再决定重试。跨系统的原子性需要单独验证。[SQLite 事务语义](https://www.sqlite.org/lang_transaction.html)

### ADR 006 · 身份和工作台

**试行** 仅绑定 127.0.0.1。本地工作台用两个测试角色演练流程。配置两枚独立令牌后只开放 API，禁用角色切换并使用独立数据库。两种模式各映射一个买家和一位商家审批人。服务支持检查调用者的金额上限。正式委托签发、撤销、多人商家权限、审计保留期限及远程部署留待接入真实主体时设计。

**界面选择** 商家首要动作是核对报价并决定是否批准。比较了对话时间线、密集表格和双栏收件箱。时间线难以同时比较多笔业务，表格会挤压审批理由。选用队列与详情并排，让商家可以对照当前条款和事件再决策。首屏只显示本机实际业务，首次可主动创建模拟请求。

### ADR 007 · 后端决定当前角色可执行的业务动作

**采用** REST、MCP 和 A2A 复用同一任务视图。业务动作由[后端规则](../src/security-governance/policy-enforcement/index.ts)结合当前状态、角色和金额上限生成。前端负责显示名称、表单和模拟身份切换。服务器重新读取任务并在写事务内校验，保留已成功请求的回执重放语义。

**原因** 同一版本的方案在审批前后可以开放不同动作。把状态规则复制到每种客户端会导致更新不同步。后续替换工作台只需遵循[工作台 HTTP 接口](protocols.md#工作台-http-接口)。这也是测试个人代理之外其他客户端的入口。

## 验证方式

运行 `npm run check`。测试使用内存库或独立临时目录。主要证据见[规划器边界](../src/coordination/task-manager/quotes.test.ts)、[业务生命周期](../test/service.test.ts)、[持久化与并发](../test/persistence.test.ts)、[HTTP 接力](../test/http.test.ts)。双连接实验用两个独立 Worker 同时各确认 60 件，初始库存 100，预期一笔订单、一次缺货和 40 件余量。故障注入实验令订单写入中断，验证扣减和确认同步回滚后可重试。

### 2026-12-12 首轮实测

Windows，Node 24.14.0，TypeScript 5.9.3。以下记录用于复核这次实现。

| 检验 | 实测观察 |
| --- | --- |
| 并发、回滚与重启 | 两个独立连接同时确认时只有一个成功，余量 40。触发器中断写单后库存恢复到 100，原请求可重试。关闭并重开数据库后重放成功请求，订单标识一致。 |
| 版本与授权 | 改价后旧版请求返回 STALE_VERSION。900 元方案在 899 元审批或用户授权额度下均被拦截。内部备注在买家视图中不可见。 |
| 独立客户端互通 | 使用 @modelcontextprotocol/sdk 1.32.2 完成初始化、列出 7 个工具、创建会话和标准询价。@a2a-js/sdk 1.3.0 从 Agent Card 发现 HTTP+JSON，接手同一任务。通过商家 HTTP 接口批准，A2A 查到等待输入。MCP 确认后，A2A 返回已完成及相同订单标识。 |
| 浏览器演练 | 用无头 Chromium 在 1440 × 950 键盘模式和 390 × 844 触控模拟、减少动态模式下完成创建、审批、切换角色、确认、修改和重新报价。模拟服务器已创建任务但响应丢失，当前页面立即重试只生成一笔任务。模拟查询失败后手动刷新可恢复。 |

第一次界面复查发现，旧版事件只显示版本号，审批人难以确认当时的价格。补充了商家可见的逐版数量、预算、交期和历史报价。复测可追溯到首版 950 元报价，买家接口会过滤这部分内部历史。重报价详情在 320 像素宽度下没有水平溢出。主按钮文字和背景的计算对比度为 6.13∶1。测试限于浏览器模拟，未覆盖真实手机或屏幕阅读器。

客户端实验使用本机独立内存库。项目默认测试直接发送 HTTP 请求，覆盖上述业务接力。完整协议兼容性、外部商家和跨主机故障仍待验证。[MCP 客户端参考](https://github.com/modelcontextprotocol/typescript-sdk/blob/v1.x/src/examples/client/simpleStreamableHttp.ts) · [A2A 客户端参考](https://github.com/a2aproject/a2a-js)
