# Session Room · 会话的创建、恢复与关闭

[模块手册](../README.md) / [协同层](README.md) · [公开入口](../../../src/coordination/session-room/index.ts) · [模块测试](../../../src/coordination/session-room/index.test.ts)

## 调用与结果

个人 Agent 断线后可以先列出当前买家的房间，按最近活动时间选取仍然有效的房间，再恢复该房间的任务。所有时间使用 UTC。每个房间固定属于一位买家，身份由服务端认证结果决定。

| 方法 | 行为 |
| --- | --- |
| `create(actor, now)` | 生成 UUID，写入买家归属并返回 `id`、`createdAt`、`lastActiveAt`、`expiresAt` 和 `closedAt`。初始 `closedAt` 为 `null` |
| `list(actor, now)` | 返回自己的房间摘要，含 `taskCount` 及 `active`、`closed` 或 `expired` 状态。空房间也可找回 |
| `resume(actor, id, now)` | 只允许恢复有效房间。[Task Manager](task-manager.md) 附上该房间的可见任务 |
| `close(actor, id, now)` | 在任务管理器的写事务内记录关闭时间。任务管理器同时取消未结束的任务、移除其待执行作业，保留已结束任务和历史记录 |
| `inspect(actor, id)` | 按归属查询房间元数据，供关闭请求重放使用 |
| `state(id, now)` | 内部查询已获授权的任务所属房间状态，不接收客户端独立查询 |

房间自创建起固定有效 24 小时。创建任务、任务状态或方案变化和主动关闭会更新 `lastActiveAt`。查询和断线恢复不会更新活动时间，也不延长有效期。[Memory & Logs](../resource/memory-logs.md) 将房间变更与任务写入放在同一 SQLite 事务内，升级旧库时由原截止时间回推创建时间，并从已存任务恢复最近活动时间。

## 边界与异常

[AuthN / AuthZ](../security-governance/authn-authz.md) 限定买家角色。存储按买家 ID 与房间 ID 联合查询，查不到或不属于当前买家均返回 `404 ROOM_NOT_FOUND`。恢复或首次关闭到期房间返回 `410 ROOM_EXPIRED`。已关闭房间返回 `410 ROOM_CLOSED`，使用相同请求标识重放关闭操作时只读取结果。房间结束后，已获授权的调用方仍能按任务标识查看历史，但不能进行审批、确认或修订。

## 验证

覆盖截止时间、房间归属、列表隔离和主动关闭。旧库升级、活动时间和迁移失败回滚见[迁移测试](../../../src/resource/memory-logs/rooms.test.ts)。房间过期后读取历史任务见[生命周期测试](../../../test/service.test.ts)。

```sh
node --test "src/coordination/session-room/*.test.ts" "src/resource/memory-logs/rooms.test.ts"
```

**待讨论**　多人共享和续期的授权规则。本版沿用单一买家和固定期限。
