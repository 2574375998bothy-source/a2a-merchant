# A2A Merchant

A2A Merchant 是一个面向商家的智能体服务。消费者通过自己的个人 Agent 提出需求和确认交易，商家 Agent 代表商家完成询价、协商和业务执行。超出日常授权的请求由商家审批，商家也可以在管理后台查看任务、异常和运行成本。

## 美国西海岸冷链回程车

[场景、数据与接口](docs/backhaul.md) · [公开数据和缺口](data/README.md) · [架构决定](docs/decisions/v0.2.md#adr-015)

车队在西雅图完成北上订单，绕行雅基马装载 1,000 箱 Gala 苹果返回洛杉矶。货主 Agent 通过本机 A2A 请求还价，车队按空返成本、整趟收益和月台条件报价。车队批准 V2 后，货主新增司机协助，双方继续协商至 V4。只对当前已批准版本创建模拟预订。

**浏览器联调** 运行 `npm run backhaul:console`，打开 [回程运输控制台](http://127.0.0.1:4312/)，用启动终端的两个令牌分别连接。参见[四轮操作表](console/INTEGRATION.md)。演示和内存控制台默认异步评估，展示同任务前 8 轮的谈判摘要。需要持久化时用 `npm run backhaul:start -- --async-planning`。省略该参数可沿用同步 API。

使用 Node.js 24.12 或更新的 24.x，无需外部密钥。PowerShell 可使用 `npm.cmd`。回程服务默认用[本地模拟模型](docs/modules/execution/merchant-agent.md)建议协商策略。下方命令行演示打印车队建议和货主响应，加 `--rules` 可对照纯规则结果。

```sh
npm run backhaul:demo -- --merchant
npm run backhaul:demo -- --rules
npm run backhaul:demo -- --interactive
npm run backhaul:demo -- --loss
npm run backhaul:demo -- --delay
npm run backhaul:demo -- --marten
```

默认演示自动扮演审批人，`--interactive` 由操作者逐次决定。每次使用新的内存库。需要持久化和独立身份时，`npm run backhaul:start` 启动本地 API，默认端口 4312。使用历史行情和明确的情境假设，不实际派车或支付。

## 01 · 独立合成订单

在根目录用 `npm run backhaul:market -- 2024-01-25` 查当期参考。`npm run backhaul:scenario -- gala-jan` 启动车队内存服务，另一终端运行 `npm run backhaul:shipper -- gala-jan` 查看货主本地限额。可改用 `gala-feb`。带地址询价、数据目录、分角色接口和复现命令见[场景手册](docs/scenarios.md)。旧演示默认入口保持不变。

## Gala 回程经济模型（离线研究）

[研究总览](docs/economics/README.md) · [模型、手算和复核命令](docs/economics/economic-model.md) · [公式与参数对照](data/economics/formula-map.csv)

货主和车队分别使用标记为 `synthetic` 的本方模拟数据计算价格边界。只有离线验算器比较双方结果。正式业务引擎尚未接入新版模型。在仓库根目录用 Python 3.10+ 运行以下检查。

```sh
python data/economics/build.py --check
python data/economics/check_model_inputs.py --check
python data/economics/test_economic_model.py
python data/economics/verify_economics.py --check
```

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

## 运行原型

需要 Node.js 24.12 或更新的 24.x 版本。在仓库根目录运行以下命令，无需模型密钥或额外服务。

```sh
npm start
```

打开 [本地模拟工作台](http://127.0.0.1:4310/)。如果 PowerShell 拦截 npm.ps1，可使用 `npm.cmd start`。按 Ctrl+C 停止。数据保存在本机 `.local/demo.sqlite`。Node 24.14.0 启动时会显示内置 SQLite 的实验性提示。

### 协同层联调

用 `npm start -- --async-planning` 启动异步样例。直接委派下方示例时，首次响应为 `planning`，稍后查询同一任务进入待审批。该模式使用本地候选选择器，无需模型密钥。默认 `npm start` 保留同步选择。

**数据库升级**　模拟商品与回程演示各自使用独立数据库。首次打开旧库时，程序会自动升级到 schema 3，新增可空的商品候选标识。旧程序无法直接打开升级后的库。如需回退，请在升级前停服备份数据库。旧商品报价仅在能唯一匹配原模拟商品选项时可继续办理。详见[候选复核](docs/modules/execution/capability-engine.md)和[迁移说明](docs/modules/resource/memory-logs.md)。

- 断线后可用 `list_rooms` 找回自己的房间。关闭房间会取消该房间内全部未结束任务，已完成订单保留。
- 修订可以只提交变化的条件，也可以恢复早期需求。两种方式都生成新版并重新核验。操作示例见 [A2A](docs/protocols/a2a.md)。
- 运行 `node --test "src/coordination/*/*.test.ts" "test/coordination*.test.ts"` 验证跨协议续办、审批隔离、取消与重启恢复。测试使用独立临时库。详见[协同层手册](docs/modules/coordination/README.md)。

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
