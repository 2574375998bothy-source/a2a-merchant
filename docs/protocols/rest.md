# REST · 工作台与商家审批

[接入总览](README.md) · [REST](rest.md) · [MCP](mcp.md) · [A2A](a2a.md) · [Agent Gateway](../modules/access/agent-gateway.md)

## 工作台 HTTP 接口

工作台通过同源 `/api` 访问业务。默认本机模式使用 `X-Demo-Role: buyer` 或 `X-Demo-Role: merchant`。双令牌模式使用服务端保管的对应角色令牌。POST 传入 JSON 对象，成功返回 200 和下表中的对象。所有写入都需要 `requestId`，同一动作重试须复用它。

| 接口 | 调用方和入参 | 返回 |
| --- | --- | --- |
| GET /api/catalog | 公开 | name、stock、options，每个选项含 days、unitPrice |
| POST /api/rooms | 买家提供 requestId | id、createdAt、lastActiveAt、expiresAt、closedAt |
| GET /api/rooms | 买家查看自己的会话 | 会话摘要数组，含 status 和 taskCount |
| GET /api/rooms/{id} | 会话所属买家 | 会话及其 tasks |
| POST /api/rooms/{id}/close | 会话所属买家提供 requestId | 关闭后的会话，未完成的任务一并取消 |
| POST /api/tasks | 买家提供 requestId、roomId、path、quantity、budget、maxDays。path 为 standard 或 delegated，后者可省略 roomId | 任务 |
| GET /api/tasks | 买家查看本人任务，商家查看本店任务 | 任务数组，最近更新在前 |
| GET /api/tasks/{id} | 具备读取权限的角色 | 任务 |
| POST /api/tasks/{id}/{action} | 提供 requestId、当前 version 及动作参数 | 更新后的任务 |

任务含 `id`、`roomId`、`version`、`path`、`demand`、`status`、`reason`、`availableActions`、`updatedAt`、`events`。对当前角色可见的报价使用可选的 `offer`，含总价 total、交期 days 和到期时间 expiresAt。成交后返回 orderId。只有商家可读取 internal、事件中的 note 和 previousTerms。金额为人民币整数元，时间为 ISO 8601 字符串。

**按钮依据当前响应中的 availableActions 渲染。** 例如同一笔待审批的任务，商家可能收到 `["approve","request-revision","reject"]`，买家收到 `["revise","cancel"]`。审批通过后，买家重新读取任务即可看到 confirm。空数组表示当前角色无可执行动作，是否成交仍看 status 与 orderId。

- 买家操作有 delegate、revise、confirm 和 cancel。revise 可提交 quantity、budget、maxDays 中的一项或多项。例如 `{"requestId":"revise-1","version":1,"budget":1000}` 只更新预算，沿用版本 1 的数量与交期。修订事件的 `changes` 给出发生变化的条件及原值和新值。
- 也可用 `{"requestId":"restore-1","version":2,"restoreVersion":1}` 调用 revise，恢复同一任务的旧版需求并生成版本 3。此时不能再传需求字段。旧版报价与审批不继承，修订事件会标明来源版本。
- 商家操作有 approve、request-revision 和 reject，可附内部 note，最多 500 个字符。
- 操作请求只提交相应参数。服务器在事务中核验身份、版本、状态和额度。批准与确认时还会检查原候选和实时可行性。客户端无需提交候选标识。若资源或条款变化导致原方案失效，收到 `409 INVALID_STATE` 后应重新核对并发起修订。确认时库存不足则任务进入 `unavailable`，不会生成订单。
- 失败返回 `{"error":{"code":"STALE_VERSION","message":"方案已更新，请刷新后核对新版本"}}` 这类结构。按 code 处理，message 用于提示。400 表示输入有误，401/403 涉及身份或权限，404 表示资源不可见，409 表示冲突，410 表示会话过期或已关闭。版本冲突时重新读取详情并让用户核对条款。

## 商家审批入口

默认本机模式可以直接从工作台处理。双令牌 API 模式中，商家使用 `Authorization: Bearer <merchant token>`，通过 `GET /api/tasks` 查看列表，或用 `GET /api/tasks/{id}` 获取单项详情。对处于 awaiting_approval 的当前版本发送 `POST /api/tasks/{id}/approve`、`/reject` 或 `/request-revision`。请求类型为 application/json，示例中的版本取实际任务返回值。

```json
{"requestId":"approve-1","version":2,"note":"已核对交期和折扣"}
```

note 选填，仅供商家查阅。收到 409 时重新获取任务核对状态。请求超时后，用相同操作、相同请求标识和原参数重试。重放返回该任务的当前视图，用户仍需确认生效的版本。跨入口示例见 [HTTP 测试](../../test/http.test.ts)。
