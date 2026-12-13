# 协议接入

[FreshLink 独立接口](freshlink.md)位于 4311 端口，使用门店身份、MYR sen、六个 MCP 工具及 A2A 协商，不支持下单。下文为原工作台协议。

[文档导航](../README.md) · [接入层](../modules/access/README.md) · [兼容约定](../decisions/v0.2.md#adr-010)

本地服务默认位于 `http://127.0.0.1:4310`。公开发现用 `GET /.well-known/agent-card.json`。MCP 和 A2A 客户端使用 `Authorization: Bearer <buyer token>`，商家审批走独立入口。MCP 和 A2A 适配器只返回买方可见的业务记录。公开目录位于 `GET /api/catalog`。两个公开 GET 均无需令牌，MCP 工具调用需要买家身份。

| 调用者 | 入口 | 适用操作 |
| --- | --- | --- |
| 工作台、商家和测试买家 | [REST](rest.md) | 管理会话、提交需求、查看任务、审批、确认与取消 |
| 个人 Agent | [MCP](mcp.md) | 初始化、列出七个工具、标准询价、确认或取消 |
| 个人 Agent | [A2A](a2a.md) | 直接委派、接手已有任务、修订、确认、查询和取消 |

## 跨协议办理示例

1. 按 [MCP 示例](mcp.md)创建房间并提交 10 件、900 元、3 天的标准询价。记录任务的 `id`、`roomId` 和 `version`。
2. 看到 `escalation_suggested` 后，取得买家委派许可。按 [A2A 示例](a2a.md)发送 `delegate`，把原任务 ID 放入 `message.taskId`，用当前版本构造 data。委派后读取新版本。
3. 商家走 [REST 审批入口](rest.md#商家审批入口)批准该版本。买家查询任务，核对 `offer` 和 `availableActions`。
4. 买家接受条款后用 MCP 的 `confirm` 提交当前版本。查询同一任务，核对 `completed` 和 `orderId`。可执行示例见 [HTTP 集成测试](../../test/http.test.ts)。

## 请求标识与重试

A2A 发送消息时用 `messageId` 作为业务 `requestId`，用 `contextId` 对应 `roomId`。取消操作单独传 `metadata.requestId`。MCP 的 JSON-RPC `id` 只关联请求和响应。重试时保留同一身份、动作、业务请求标识及原参数。服务会返回当前可见结果，详见[请求回执](../modules/resource/memory-logs.md)。
