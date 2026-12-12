# 协议接入 v0.1

本地服务默认位于 `http://127.0.0.1:4310`。公开发现用 `GET /.well-known/agent-card.json`。协议操作都携带 `Authorization: Bearer <buyer token>`，商家审批走独立入口。协议适配器只返回买方可见的业务记录。

## 工作台 HTTP 接口

工作台通过同源 `/api` 访问业务。默认本机模式使用 `X-Demo-Role: buyer` 或 `X-Demo-Role: merchant`。双令牌模式使用服务端保管的对应角色令牌。POST 传入 JSON 对象，成功返回 200 和下表中的对象。所有写入都需要 `requestId`，同一动作重试须复用它。

| 接口 | 调用方和入参 | 返回 |
| --- | --- | --- |
| GET /api/catalog | 公开 | name、stock、options，每个选项含 days、unitPrice |
| POST /api/rooms | 买家提供 requestId | id、expiresAt |
| GET /api/rooms/{id} | 会话所属买家 | id、expiresAt、tasks |
| POST /api/tasks | 买家提供 requestId、roomId、path、quantity、budget、maxDays。path 为 standard 或 delegated，后者可省略 roomId | 任务 |
| GET /api/tasks | 买家查看本人任务，商家查看本店任务 | 任务数组，最近更新在前 |
| GET /api/tasks/{id} | 具备读取权限的角色 | 任务 |
| POST /api/tasks/{id}/{action} | 提供 requestId、当前 version 及动作参数 | 更新后的任务 |

任务含 `id`、`roomId`、`version`、`path`、`demand`、`status`、`reason`、`availableActions`、`updatedAt`、`events`。对当前角色可见的报价使用可选的 `offer`，含总价 total、交期 days 和到期时间 expiresAt。成交后返回 orderId。只有商家可读取 internal、事件中的 note 和 previousTerms。金额为人民币整数元，时间为 ISO 8601 字符串。

**按钮依据当前响应中的 availableActions 渲染。** 例如同一笔待审批的任务，商家可能收到 `["approve","request-revision","reject"]`，买家收到 `["revise","cancel"]`。审批通过后，买家重新读取任务即可看到 confirm。空数组表示当前角色无可执行动作，是否成交仍看 status 与 orderId。

- 买家操作有 delegate、revise、confirm 和 cancel。revise 还需完整提交 quantity、budget 和 maxDays。
- 商家操作有 approve、request-revision 和 reject，可附内部 note，最多 500 个字符。
- 操作请求只提交相应参数。服务器在事务中核验身份、版本、状态和额度。提交订单时另核验报价、授权及库存。多个客户端可能同时操作同一任务。
- 失败返回 `{"error":{"code":"STALE_VERSION","message":"方案已更新，请刷新后核对新版本"}}` 这类结构。按 code 处理，message 用于提示。400 表示输入有误，401/403 涉及身份或权限，404 表示资源不可见，409 表示冲突，410 表示会话过期。版本冲突时重新读取详情并让用户核对条款。

## MCP 标准办理

采用 2025-11-25 版 Streamable HTTP 的无状态 JSON 响应方式。向 `/mcp` POST 单条 JSON-RPC 2.0 消息，使用 `Content-Type: application/json` 和 `Accept: application/json, text/event-stream`。初始化后发送 `MCP-Protocol-Version: 2025-11-25`。服务支持 `ping`、工具列表和调用，GET 返回 405，通知返回 202。初始化、通知和工具调用依次如下，每行单独发送。[传输规范](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) · [生命周期](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) · [工具](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)

```jsonl
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"buyer","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"open_room","arguments":{"requestId":"room-1"}}}
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"quote","arguments":{"roomId":"<上一步的 result.structuredContent.id>","requestId":"quote-1","quantity":10,"budget":900,"maxDays":3}}}
```

`catalog` 查询目录，`get_room` 恢复交互，`get_task` 查询任务。若标准报价返回 `escalation_suggested`，由 Personal Agent 根据委托决定是否发送下述 `delegate`。用户明确接受当前版本后，可调用 `confirm`。取消用 `cancel`。两者参数均为 `{taskId, version, requestId}`。JSON-RPC 的 `id` 用于关联请求和返回，业务重试需复用原 `requestId`。

## A2A 复杂委派

采用 A2A 1.0 HTTP+JSON 的 SendMessage、GetTask、CancelTask 子集。所有请求附 `A2A-Version: 1.0`，POST 使用 `Content-Type: application/a2a+json`。审批由商家异步处理，本版要求 `returnImmediately: true`，客户端轮询进度。消息仅接收一个结构化 data part。流式传输、推送、任务列表和历史回放留待后续。[A2A 数据结构和 HTTP 绑定](https://a2a-protocol.org/latest/specification/) · [任务生命周期](https://a2a-protocol.org/latest/topics/life-of-a-task/)

直接向 `POST /a2a/message:send` 发送下例。新任务可指定 `message.contextId` 复用已有房间，省略时创建房间。数量范围 1 至 100，预算为 1 至 1,000,000 元人民币的整数总价，最晚交付天数为 1 至 30 的整数。

```json
{
  "configuration": {"returnImmediately": true},
  "message": {
    "role": "ROLE_USER",
    "messageId": "start-1",
    "parts": [{"data": {"action":"start","quantity":10,"budget":900,"maxDays":3}}]
  }
}
```

发送结果位于 `task`，查询 `GET /a2a/tasks/{id}` 则直接返回任务。两者都从任务的 `artifacts[0].parts[0].data` 读取业务状态和当前版本。后续消息指定 `message.taskId`，可附匹配的 `message.contextId`，按下表替换 data。每个新动作更换 `messageId`，同一动作重试沿用原值。

| data | 作用 |
| --- | --- |
| `{"action":"delegate","version":1}` | 将标准路径返回的任务委派给商家 |
| `{"action":"revise","version":1,"quantity":10,"budget":1000,"maxDays":3}` | 提交完整的新约束 |
| `{"action":"confirm","version":2}` | 用户接受指定版本后下单 |

取消请求用 `POST /a2a/tasks/{id}:cancel`，请求体为 `{"metadata":{"requestId":"cancel-1","version":2}}`。

商家审批中返回 `TASK_STATE_WORKING`。需要用户确认、补充、重新协商或决定是否委派时返回 `TASK_STATE_INPUT_REQUIRED`，过期和资源不足同样允许修订。完成、拒绝、取消分别对应 `TASK_STATE_COMPLETED`、`TASK_STATE_REJECTED`、`TASK_STATE_CANCELED`。业务结果以任务内的订单记录为准。

## 商家审批入口

默认本机模式可以直接从工作台处理。双令牌 API 模式中，商家使用 `Authorization: Bearer <merchant token>`，通过 `GET /api/tasks` 查看列表，或用 `GET /api/tasks/{id}` 获取单项详情。对处于 awaiting_approval 的当前版本发送 `POST /api/tasks/{id}/approve`、`/reject` 或 `/request-revision`。请求类型为 application/json，示例中的版本取实际任务返回值。

```json
{"requestId":"approve-1","version":2,"note":"已核对交期和折扣"}
```

note 选填，仅供商家查阅。收到 409 时重新获取任务核对状态。请求超时后，用相同操作、相同请求标识和原参数重试。重放返回该任务的当前视图，用户仍需确认生效的版本。跨入口示例见 [HTTP 测试](../test/http.test.ts)。
