# Agent Gateway · 请求接入与协议转换

[模块手册](../README.md) / [接入层](README.md) · [公开入口](../../../src/access/agent-gateway/index.ts) · [模块测试](../../../src/access/agent-gateway/protocols.test.ts)

## 调用与结果

`gateway(merchant, credentials?)` 创建 HTTP 服务，由 [main.ts](../../../src/main.ts) 监听本机端口。传入的 `Merchant` 是 [Task Manager](../coordination/task-manager.md) 的公共方法集合。网关本身不保存会话或任务。

1. Host 必须为 `127.0.0.1:<实际端口>`，如有 Origin 也须同源。接收请求的超时设置为 15 秒。
2. POST 接受 JSON 或 A2A JSON。超过 64 KiB、媒体类型不支持、解析失败分别返回 413、415、400。
3. [protocol(req)](../../../src/access/agent-gateway/protocols.ts) 优先处理公开卡片、[MCP](../../../src/access/agent-gateway/mcp.ts) 和 [A2A](../../../src/access/agent-gateway/a2a.ts)。返回 `undefined` 时主入口继续匹配公开目录和 [REST](../../../src/access/agent-gateway/rest.ts)。
4. 受保护请求通过 [AuthN / AuthZ](../security-governance/authn-authz.md) 取得身份。适配器将业务结果编码为 HTTP 响应。

## FreshLink 独立入口

`freshGateway(merchant, tokens)` 与现有入口共用本机 HTTP 检查、MCP 消息封装和 A2A 任务映射。[FreshLink 适配器](../../../src/access/agent-gateway/freshlink.ts)单独选择发现卡、六个 MCP 工具和允许的协商参数。服务只提供 API，目录与卡片公开，买家可发起标准询价并在同一任务上协商。买家和商家都能用 REST 读取各自可见的任务。该入口不提供工作台、审批、确认或下单操作。

详见[协议示例](../../protocols/freshlink.md)和[适配器测试](../../../src/access/agent-gateway/freshlink.test.ts)。`negotiating` 和 `awaiting_approval` 都映射到 `TASK_STATE_WORKING`。自动轮询只持续到 `negotiating` 结束。

## 边界与异常

同一次旧版本取消在三个入口的表现不同。客户端应重新取回任务，核对当前版本和可执行动作。

| 入口 | 当前可观察结果 |
| --- | --- |
| REST | HTTP 409，`error.code = STALE_VERSION` |
| MCP | HTTP 200，`result.isError = true`，文本包含 `STALE_VERSION` |
| A2A | HTTP 400，`error.details[0].reason = TASK_NOT_CANCELABLE`。取消路径将所有 409 合并处理 |

[协议示例](../../protocols/README.md)说明如何在不同入口间复用任务和请求标识。

## 验证

检查通知、未知工具、A2A 上下文和状态映射。再运行 [HTTP 集成测试](../../../test/http.test.ts)，覆盖同源限制、令牌模式和跨协议下单。

```sh
node --test "src/access/agent-gateway/*.test.ts"
```

**待讨论**　是否区分用户、Agent、客户端与委托身份，如何统一错误恢复提示和请求追踪。当前三个适配器直接调用业务方法。
