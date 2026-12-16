# Agent Gateway · 请求接入与协议转换

[模块手册](../README.md) / [接入层](README.md) · [公开入口](../../../src/access/agent-gateway/index.ts) · [模块测试](../../../src/access/agent-gateway/protocols.test.ts)

<a id="public-demo"></a>

## 评委体验模式

仅在显式运行 `node src/main.ts public-demo` 时启用。将 `DEMO_ORIGIN` 设为完整 HTTPS 来源（不含结尾斜线），反向代理保留浏览器 Host 和 Origin，转发至回环地址 4312。外层按来源 IP 限制请求速率。禁止直接公开 Node 端口。

控制台同源 POST JSON `{}` 到 `/demo/session`，返回 201 和当前演示的 buyer、merchant 临时凭据。每位体验者扮演两种模拟角色。网关按令牌选择独立的 Task Manager，再由 AuthN / AuthZ 验证身份。每次访问最长 30 分钟，最多 60 次写请求，同时最多 64 次访问。达到上限时分别返回 401、429、503。刷新创建新体验，旧环境到期后释放，重启清空。仅使用模拟数据，无真实订单、支付或外部模型调用。

## 本机模式的调用与结果

`gateway(merchant, credentials?)` 创建 HTTP 服务，由 [main.ts](../../../src/main.ts) 监听本机端口。传入的 `Merchant` 是 [Task Manager](../coordination/task-manager.md) 的公共方法集合。网关本身不保存会话或任务。

1. Host 必须为 `127.0.0.1:<实际端口>`，如有 Origin 也须同源。接收请求的超时设置为 15 秒。
2. POST 接受 JSON 或 A2A JSON。超过 64 KiB、媒体类型不支持、解析失败分别返回 413、415、400。
3. [protocol(req)](../../../src/access/agent-gateway/protocols.ts) 优先处理公开卡片、[MCP](../../../src/access/agent-gateway/mcp.ts) 和 [A2A](../../../src/access/agent-gateway/a2a.ts)。返回 `undefined` 时主入口继续匹配公开目录和 [REST](../../../src/access/agent-gateway/rest.ts)。
4. 受保护请求通过 [AuthN / AuthZ](../security-governance/authn-authz.md) 取得身份。适配器将业务结果编码为 HTTP 响应。

## 回程控制台

`backhaulGateway` 在 `/` 和 `/console/` 提供控制台，只开放白名单中的页面、本地脚本和 WOFF2 字体。`GET /a2a/tasks` 先核验货主身份和 A2A 1.0，再由 `BackhaulManager.list(actor)` 按货主筛选，逐条转换成 A2A 任务。当前单班次服务一次返回全量。车队身份继续使用 `GET /api/tasks`，审批和确认接口不变。详见[联调说明](../../../console/INTEGRATION.md)和 [ADR 017](../../decisions/v0.2.md#adr-017)。

## 边界与异常

同一次旧版本取消在三个入口的表现不同。客户端应重新取回任务，核对当前版本和可执行动作。

| 入口 | 当前可观察结果 |
| --- | --- |
| REST | HTTP 409，`error.code = STALE_VERSION` |
| MCP | HTTP 200，`result.isError = true`，文本包含 `STALE_VERSION` |
| A2A | HTTP 400，`error.details[0].reason = TASK_NOT_CANCELABLE`。取消路径将所有 409 合并处理 |

[协议示例](../../protocols/README.md)说明如何在不同入口间复用任务和请求标识。买家可以通过 REST 和 MCP 列出、恢复、关闭自己的会话。REST 和 A2A 修订时传入本次修改的条件或 `restoreVersion`。Task Manager 核对当前版本后合并条件或恢复旧版需求。A2A 的 `TASK_STATE_WORKING` 覆盖规划和等待商家审批两个阶段，客户端通过任务中的业务状态区分。

## 验证

检查通知、未知工具、A2A 上下文和状态映射。再运行 [HTTP 集成测试](../../../test/http.test.ts)，覆盖同源限制、令牌模式和跨协议下单。

```sh
node --test "src/access/agent-gateway/*.test.ts"
node --test test/coordination-http.test.ts
```

**待讨论**　是否区分用户、Agent、客户端与委托身份，如何统一错误恢复提示和请求追踪。当前三个适配器直接调用业务方法。

## 本机协商实例

显式启用 V1 协商时，回程发现卡响应头 `X-Backhaul-Instance` 给出当前内存实例的随机标识，同时禁止缓存。客户端在 A2A 请求中传回该头。若提供的标识不匹配，网关在进入任务管理前返回 409。它不提供身份权限。现有无此头的客户端仍按原协议核权。见[06 验收](../../economics/a2a-v1.md)。
