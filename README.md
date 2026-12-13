# A2A Merchant

A2A Merchant 是一个面向商家的智能体服务。消费者通过自己的个人 Agent 提出需求和确认交易，商家 Agent 代表商家完成询价、协商和业务执行。超出日常授权的请求由商家审批，商家也可以在管理后台查看任务、异常和运行成本。

## FreshLink 区域仓 MVP

[演示手册与数据字典](docs/freshlink.md) · [商家协议接入](docs/protocols/freshlink.md) · [公开目录](src/resource/open-resources/freshlink.v1.json) · [受保护模拟种子](src/resource/protected-business-resources/freshlink.v1.json)

FreshLink 使用独立的 SQLite 数据库。12 个冷藏商品、8 家门店、36 个批次和 4 个班次支撑标准报价、加站审批申请和多轮协商。需要 Node.js 24.12 或更新的 24.x。PowerShell 可使用 `npm.cmd`。

```sh
npm run fresh:init
npm run fresh:check
npm run fresh:demo -- --merchant
npm run fresh:variants
```

演示默认用离线规则和独立内存快照走本机 MCP、A2A。常驻服务用 `npm run fresh:start`，端口 4311。配置兼容模型接口后可单独运行 `npm run fresh:live`。本入口止于待审批、待确认或无可接受方案，不下单。

## Architecture v0.2

后端按六层、17 个模块组织。下表可直接打开模块说明、公开入口和测试。[文档导航](docs/README.md) · [系统调用关系](docs/architecture/v0.2.md) · [架构决策](docs/decisions/README.md) · [协作约定](AGENTS.md)

| 层级 | 模块文档 | 源码 |
| --- | --- | --- |
| [01 接入层](docs/modules/access/README.md) | [Agent Gateway](docs/modules/access/agent-gateway.md) | [access](src/access/) |
| [02 发现层](docs/modules/discovery/README.md) | [System Card](docs/modules/discovery/system-card.md) · [Agent Skills](docs/modules/discovery/agent-skills.md) | [discovery](src/discovery/) |
| [03 协同层](docs/modules/coordination/README.md) | [Session Room](docs/modules/coordination/session-room.md) · [Shared Context](docs/modules/coordination/shared-context.md) · [Task Manager](docs/modules/coordination/task-manager.md) | [coordination](src/coordination/) |
| [04 执行层](docs/modules/execution/README.md) | [Capability Engine](docs/modules/execution/capability-engine.md) · [Merchant Agent](docs/modules/execution/merchant-agent.md) · [Human Approver](docs/modules/execution/human-approver.md) | [execution](src/execution/) |
| [05 资源层](docs/modules/resource/README.md) | [Open Resources](docs/modules/resource/open-resources.md) · [Protected Business Resources](docs/modules/resource/protected-business-resources.md) · [Memory & Logs](docs/modules/resource/memory-logs.md) | [resource](src/resource/) |
| [06 安全与治理层](docs/modules/security-governance/README.md) | [AuthN / AuthZ](docs/modules/security-governance/authn-authz.md) · [Policy Enforcement](docs/modules/security-governance/policy-enforcement.md) · [Privacy Protection](docs/modules/security-governance/privacy-protection.md) · [Audit](docs/modules/security-governance/audit.md) · [Response Validation](docs/modules/security-governance/response-validation.md) | [security-governance](src/security-governance/) |

在仓库根目录运行 `node --test "src/coordination/task-manager/*.test.ts"` 可单独验证 Task Manager。替换目录即可验证其他模块。

## 运行原有单商品工作台

需要 Node.js 24.12 或更新的 24.x 版本。在仓库根目录运行以下命令，无需模型密钥或额外服务。

```sh
npm start
```

打开 [本地模拟工作台](http://127.0.0.1:4310/)。如果 PowerShell 拦截 npm.ps1，可使用 `npm.cmd start`。按 Ctrl+C 停止。数据保存在本机 `.local/demo.sqlite`。Node 24.14.0 启动时会显示内置 SQLite 的实验性提示。

### 试办一笔业务

1. 以测试买家提交 10 件、总预算 900 元、最迟 3 天交付的需求。选择标准询价后主动委派，或直接委派商家。
2. 在商家视图核对拟报价、折扣和理由。批准后回到买家视图，确认同一版报价，查看订单标识和剩余库存。
3. 再试一次，在批准后将预算改为 910 元。新版需要重新审批。若改成 1,000 元，标准报价就能满足需求。

试验使用一款模拟商品，初始库存 100 件。商家代理按确定性规则比较方案和提出调整建议。真实支付、外部模型和正式身份委托尚待接入。工作台两种角色均为本机测试身份。

### 接入与验证

- 个人代理可读取 [Agent Card](http://127.0.0.1:4310/.well-known/agent-card.json) 和[公开目录](http://127.0.0.1:4310/api/catalog)。本机测试买家可使用 `Authorization: Bearer demo-buyer`。协议范围和调用示例见[接入说明](docs/protocols/README.md)。
- 分开测试身份时，在启动进程前设置两个不同的环境变量 `A2A_BUYER_TOKEN` 和 `A2A_MERCHANT_TOKEN`。此模式只提供 API，使用 `.local/api.sqlite`，禁用工作台角色切换。两种模式都仅监听 127.0.0.1，默认端口为 4310，可通过 `PORT` 调整。
- `npm test` 运行隔离的自动化测试。要同时检查 TypeScript 类型和模块边界，先运行 `npm ci`，再运行 `npm run check`。

## 项目文档

工作台仅用于联调。调整布局和配色可直接编辑 [HTML](web/index.html) 和 [CSS](web/style.css)，页面交互在 [app.js](web/app.js)，请求封装在 [api.js](web/api.js)。替换整个界面时可直接使用[工作台 HTTP 接口](docs/protocols/rest.md#工作台-http-接口)。

- [Architecture v0.1](docs/architecture/v0.1.md)记录首版业务状态、试验参数和验证方法。[首版决策](docs/decisions/v0.1.md)说明设计依据。
- [项目设计](PROJECT.md)涵盖产品定位、商家审批和原型范围。
- [后端架构](docs/architecture/backend-architecture.md)涵盖五层业务职责与跨层安全治理、MCP 和 A2A 执行路径及会话边界。
