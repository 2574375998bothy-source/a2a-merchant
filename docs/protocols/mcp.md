# MCP 标准办理

[接入总览](README.md) · [REST](rest.md) · [MCP](mcp.md) · [A2A](a2a.md) · [Agent Gateway](../modules/access/agent-gateway.md)

采用 2025-11-25 版 Streamable HTTP 的无状态 JSON 响应方式。向 `/mcp` POST 单条 JSON-RPC 2.0 消息，使用 `Content-Type: application/json` 和 `Accept: application/json, text/event-stream`。初始化后发送 `MCP-Protocol-Version: 2025-11-25`。服务支持 `ping`、工具列表和调用，GET 返回 405，通知返回 202。初始化、通知和工具调用依次如下，每行单独发送。[传输规范](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) · [生命周期](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) · [工具](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)

```jsonl
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"buyer","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"open_room","arguments":{"requestId":"room-1"}}}
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"quote","arguments":{"roomId":"<上一步的 result.structuredContent.id>","requestId":"quote-1","quantity":10,"budget":900,"maxDays":3}}}
```

`catalog` 查询目录，`get_room` 恢复交互，`get_task` 查询任务。若标准报价返回 `escalation_suggested`，由 Personal Agent 根据委托决定是否发送[A2A 委派消息](a2a.md)。用户明确接受当前版本后，可调用 `confirm`。取消用 `cancel`。两者参数均为 `{taskId, version, requestId}`。JSON-RPC 的 `id` 用于关联请求和返回，业务重试需复用原 `requestId`。

## 找回或关闭会话

断线后，使用原买家身份调用 `list_rooms`，从 `result.structuredContent.items` 读取会话摘要。只对状态为 `active` 的会话使用 `get_room`。关闭会话会取消其中全部未完成的任务，须先取得买家同意。关闭后可以按任务 ID 用 `get_task` 查看历史。

```jsonl
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"list_rooms","arguments":{}}}
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"get_room","arguments":{"roomId":"<会话 ID>"}}}
{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"close_room","arguments":{"roomId":"<会话 ID>","requestId":"close-1"}}}
```

## 读懂工具错误

先检查 HTTP 状态，再检查 JSON-RPC 的 `error` 和 `result.isError`。未知工具或多余参数可能返回 `-32602`。业务执行失败时，HTTP 仍可返回 200，错误码和提示在 `result.content[0].text` 中。遇到 `STALE_VERSION` 时先调用 `get_task` 核对新条款。
