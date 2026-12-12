# A2A Merchant

A2A Merchant 是一个面向商家的智能体服务。消费者通过自己的个人 Agent 提出需求和确认交易，商家 Agent 代表商家完成询价、协商和业务执行。超出日常授权的请求由商家审批，商家也可以在管理后台查看任务、异常和运行成本。

## Architecture v0.2

后端按六层、17 个模块组织。每个模块目录都有 `index.ts` 公开入口和独立测试。[模块索引与架构决策](docs/architecture-v0.2.md) · [后续协作约定](AGENTS.md)

| 工程目录 | 维护单元 |
| --- | --- |
| [接入层](src/access/) | Agent Gateway |
| [发现层](src/discovery/) | System Card、Agent Skills |
| [协同层](src/coordination/) | Session Room、Shared Context、Task Manager |
| [执行层](src/execution/) | Capability Engine、Merchant Agent、Human Approver |
| [资源层](src/resource/) | Open Resources、Protected Business Resources、Memory & Logs |
| [安全与治理层](src/security-governance/) | AuthN / AuthZ、Policy Enforcement、Privacy Protection、Audit、Response Validation |

在仓库根目录运行 `node --test "src/coordination/task-manager/*.test.ts"` 可单独验证 Task Manager。替换目录即可验证其他模块。

## 运行原型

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

- 个人代理可读取 [Agent Card](http://127.0.0.1:4310/.well-known/agent-card.json) 和[公开目录](http://127.0.0.1:4310/api/catalog)。本机测试买家可使用 `Authorization: Bearer demo-buyer`。协议范围和调用示例见[接入说明](docs/protocols.md)。
- 分开测试身份时，在启动进程前设置两个不同的环境变量 `A2A_BUYER_TOKEN` 和 `A2A_MERCHANT_TOKEN`。此模式只提供 API，使用 `.local/api.sqlite`，禁用工作台角色切换。两种模式都仅监听 127.0.0.1，默认端口为 4310，可通过 `PORT` 调整。
- `npm test` 运行隔离的自动化测试。要同时检查 TypeScript 类型和模块边界，先运行 `npm ci`，再运行 `npm run check`。

## 项目文档

工作台仅用于联调。调整布局和配色可直接编辑 [HTML](web/index.html) 和 [CSS](web/style.css)，页面交互在 [app.js](web/app.js)，请求封装在 [api.js](web/api.js)。替换整个界面时可直接使用[工作台 HTTP 接口](docs/protocols.md#工作台-http-接口)。

- [Architecture v0.1 与决策记录](docs/architecture-v0.1.md)记录首版业务状态、试验参数和验证方法。
- [项目设计](PROJECT.md)涵盖产品定位、商家审批和原型范围。
- [后端架构](docs/backend-architecture.md)涵盖五层业务职责与跨层安全治理、MCP 和 A2A 执行路径及会话边界。
