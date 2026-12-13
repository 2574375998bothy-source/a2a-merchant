# FreshLink 报价与协商接口

[协议索引](README.md) · [接入层 / Agent Gateway](../modules/access/agent-gateway.md) · [发现层 / Agent Skills](../modules/discovery/agent-skills.md) · [门店身份](../modules/security-governance/authn-authz.md)

FreshLink 的本机 API 独立于原工作台。所有报价以整箱计量，金额为整数 sen，100 sen 等于 RM1。送达时间均指吉隆坡当地次日，使用 24 小时制 `HH:mm`。这个入口提供询价、协商、查询和取消。需要调度审批或店主接受条款时，演示停在待处理状态，不会生成订单或占用库存。

| 调用者 | 接口 | 能力 |
| --- | --- | --- |
| 公开 | `GET /.well-known/agent-card.json`、`GET /api/catalog` | 读取协商技能、商品、价格与标准配送规则 |
| 门店买家 | `POST /mcp` | 创建会话、询价、恢复会话、查看或取消任务 |
| 门店买家 | `POST /a2a/message:send`、`GET /a2a/tasks/{id}`、`POST /a2a/tasks/{id}:cancel` | 沿用 MCP 任务，委派、修订、查询或取消 |
| 门店买家、商家 | `GET /api/tasks`、`GET /api/tasks/{id}` | 读取当前身份可见的任务列表或详情 |

受保护调用都要发送 `Authorization: Bearer <token>`。门店由令牌决定。买家只读本店任务，商家可核验内部依据。正文不要附带令牌、其他门店、私有销量预测或库存字段。

在本机执行 `npm run fresh:demo` 可运行三个独立场景。运行 `npm run fresh:start` 后，默认地址为 `http://127.0.0.1:4311`。未配置令牌时，服务首次启动会将身份写入 `.local/freshlink-identities.json`。也可以在本地环境变量 `FRESHLINK_TOKENS` 中填入 JSON，例如 `{"buyers":{"MINIMART":"<门店令牌>"},"merchant":"<商家令牌>"}`，替换占位内容并为每个身份配置不同的令牌。详见[数据与服务手册](../freshlink.md)。

## MCP 标准询价

使用 `Content-Type: application/json` 和 `MCP-Protocol-Version: 2025-11-25`。执行 `tools/list` 查看六个工具。用 `open_room` 和唯一的 `requestId` 创建房间，取结果 `result.structuredContent.id` 作为以下 `roomId`。

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/call",
  "params": {
    "name": "quote",
    "arguments": {
      "requestId": "quote-yogurt-1", "roomId": "<roomId>",
      "sku": "YOG-001", "cases": 8, "requestedBy": "07:00"
    }
  }
}
```

该工具只接受上面五个字段。任务位于 `result.structuredContent`。记录 `id`、`roomId`、`version` 和 `availableActions`。个人代理根据本地预算评估报价，无需把预算交给标准询价工具。`get_task` 接收 `taskId`，`get_room` 接收 `roomId`，`catalog` 不需要参数。

## A2A 对同一任务逐轮提出条件

使用 `A2A-Version: 1.0` 和 `Content-Type: application/a2a+json`。获得授权后将原任务 ID、房间 ID 和当前版本带到 `POST /a2a/message:send`。

```json
{
  "configuration": { "returnImmediately": true },
  "message": {
    "role": "ROLE_USER",
    "messageId": "yogurt-round-1",
    "taskId": "<taskId>",
    "contextId": "<roomId>",
    "parts": [{ "data": { "action": "delegate", "version": 1, "mixBatches": true } }]
  }
}
```

发送结果在 `task.artifacts[0].parts[0].data`。查询 `GET /a2a/tasks/{id}` 时直接读取 `artifacts[0].parts[0].data`。当业务状态为 `negotiating` 时再轮询。`awaiting_approval` 在 A2A 同样显示 `TASK_STATE_WORKING`，但此时应停下等待调度。`awaiting_confirmation` 表示已有供店主核对的报价。

每轮使用新的 `messageId`，沿用同一 `taskId` 和 `contextId`，从刚读到的任务取 `version`。例如首轮短保偏多时，下一轮将 `data` 改为以下内容。

```json
{ "action": "revise", "version": 2, "mixBatches": true, "maxShortCases": 2, "minLongDays": 7 }
```

若仍超本地预算，个人代理可在店主授权范围内进一步提出放宽时限、合并配送免运费的请求。

```json
{
  "action": "revise", "version": 3, "mixBatches": true,
  "maxShortCases": 2, "minLongDays": 7, "requestedBy": "14:00", "waiveFee": true
}
```

只有在店主明确授权后才发送可选的 `budgetSen`，例如鲜奶采购授权共享 `40000`。修改数量使用 `cases`。A2A 只接受单个 JSON 数据段，不能换店、替换 SKU、直接启动任务或提交订单。

## 取消与重试

MCP `cancel` 参数为 `taskId`、`requestId` 和 `version`。A2A 取消使用 `POST /a2a/tasks/{id}:cancel`，正文为 `{"metadata":{"requestId":"cancel-1","version":4}}`，版本以实际任务为准。

超时重试保留同一身份、动作、请求标识和参数。A2A `messageId` 对应业务请求标识，MCP 的 JSON-RPC `id` 只关联消息。收到版本冲突时先查询当前任务，再决定是否重提。错误令牌返回 401，角色不符返回 403。MCP 工具执行错误在 `result.isError` 中返回，未声明的工具或参数返回 JSON-RPC 参数错误。
