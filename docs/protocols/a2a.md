# A2A 复杂委派

[接入总览](README.md) · [REST](rest.md) · [MCP](mcp.md) · [A2A](a2a.md) · [Agent Gateway](../modules/access/agent-gateway.md)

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

## 取消冲突

当前[协议适配器](../../src/access/agent-gateway/protocols.ts)把取消请求的所有业务 409 映射为 HTTP 400，`error.details[0].reason` 为 `TASK_NOT_CANCELABLE`。旧版本也会触发这个结果。先重新查询任务，核对版本、状态和可执行动作，再决定是否发起新操作。
