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
| `{"action":"revise","version":1,"budget":1000}` | 只调整预算，沿用版本 1 的数量与交期 |
| `{"action":"revise","version":2,"restoreVersion":1}` | 将版本 1 的需求作为版本 3 重新评估 |
| `{"action":"confirm","version":2}` | 用户接受指定版本后下单 |

`revise` 可以提交 `quantity`、`budget`、`maxDays` 中的一项或多项，也可以单独提供 `restoreVersion` 恢复同一任务某一旧版的全部需求。两种方式不能混用，不能用 `null` 清空必填条件。恢复时 `version` 仍须为当前版本，旧报价和审批均不沿用。版本冲突时重新获取任务，核对最新条款后再提交。

取消请求用 `POST /a2a/tasks/{id}:cancel`，请求体为 `{"metadata":{"requestId":"cancel-1","version":2}}`。

异步规划中（`planning`）和等待商家审批（`awaiting_approval`）均返回 `TASK_STATE_WORKING`。规划失败（`planning_failed`）、需要确认、需要修订或需要委派时返回 `TASK_STATE_INPUT_REQUIRED`。以任务内的 `availableActions` 为准。会话有效期内可修订过期报价，会话过期后仅可查看历史。完成、拒绝、取消分别对应 `TASK_STATE_COMPLETED`、`TASK_STATE_REJECTED`、`TASK_STATE_CANCELED`。业务结果以任务内的订单记录为准。

本地运行 `npm start -- --async-planning` 后，可用本页的 `start` 示例验证异步协商，正常情况下先返回 `planning` 再进入 `awaiting_approval`。直接启动默认服务会同步计算方案。自动化示例见[跨协议协同测试](../../test/coordination-http.test.ts)。

## 取消冲突

当前[协议适配器](../../src/access/agent-gateway/protocols.ts)把取消请求的所有业务 409 映射为 HTTP 400，`error.details[0].reason` 为 `TASK_NOT_CANCELABLE`。旧版本也会触发这个结果。先重新查询任务，核对版本、状态和可执行动作，再决定是否发起新操作。
