# Session Room · 会话的创建与恢复

[模块手册](../README.md) / [协同层](README.md) · [公开入口](../../../src/coordination/session-room/index.ts) · [模块测试](../../../src/coordination/session-room/index.test.ts)

## 调用与结果

`SessionRoom` 只需要 [Memory & Logs](../resource/memory-logs.md) 的 `createRoom` 和 `room`。`create(actor, now)` 为买家生成 UUID 和 24 小时后的 `expiresAt`，保存所有者并返回 `{id, expiresAt}`。`resume(actor, id, now)` 返回同一房间，不延长有效期。

## 边界与异常

[AuthN / AuthZ](../security-governance/authn-authz.md) 限定买家角色。存储按买家 ID 与房间 ID 联合查询，查不到或不属于当前买家均返回 `404 ROOM_NOT_FOUND`。到期时返回 `410 ROOM_EXPIRED`。[Task Manager](task-manager.md) 负责将可见任务附到房间结果，房间本身不持有任务列表。

## 验证

在截止时间前后分别恢复房间，并验证其他买家不能恢复。房间过期后读取历史任务的用例见[生命周期测试](../../../test/service.test.ts)。

```sh
node --test "src/coordination/session-room/*.test.ts"
```

**待讨论**　多人加入、主动关闭和续期是否应当影响已有任务的授权期限。
