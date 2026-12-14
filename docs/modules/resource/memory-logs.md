# Memory & Logs · 事务、版本历史和请求回执

[模块手册](../README.md) / [资源层](README.md) · [公开入口](../../../src/resource/memory-logs/index.ts) · [模块测试](../../../src/resource/memory-logs/index.test.ts)

## 调用与结果

[openDatabase(filename)](../../../src/resource/memory-logs/database.ts) 初始化 SQLite，开启外键并设置 WAL。空库使用 schema 2，初始库存 100。schema 1 在事务中升级，保留任务、订单和回执。升级失败会回滚。带其他应用标记或未知版本的库会被拒绝。升级后旧版程序无法直接读取该库。

| MemoryLogs 方法 | 读写范围 |
| --- | --- |
| `read`、`write` | 为回调提供事务与本次服务器时间 |
| `createRoom`、`room`、`listRooms`、`closeRoom` | 按买家创建、找回和关闭房间。任务写入时触发更新最近活动时间 |
| `roomWindow` | 供已校验任务归属的会话模块读取截止与关闭时间 |
| `atomic`、`jobs` | 在短事务内领取、释放、撤回和交付同一版本的规划结果 |
| `taskIds`、`task` | 买家按归属查询，商家可读取本店任务 |
| `saveProposal`、`transition` | 保存逐版快照或只更新任务当前状态 |
| `event`、`events`、`hasApproval` | 写入与查询事件，核对某任务某版本的批准 |

## 边界与异常

`write` 使用 `BEGIN IMMEDIATE`。回执键由角色、主体 ID、动作和请求 ID 组成。相同键、不同参数指纹会触发 `409 IDEMPOTENCY_CONFLICT`。相同参数重放只读取目标的当前授权视图，可能与首次响应不同。

事件保存写入当时的任务状态。旧记录缺少的状态保持为空。查询时提取历史需求用于计算差异，只有商家可取回完整旧方案和审批备注。对外交付还需经过[共享上下文](../coordination/shared-context.md)。事务内的结果组装失败也会回滚。

## 验证

模拟结果组装异常，核对记录与回执一起撤销，同一请求可重试。重启恢复、故障注入及并发写入见[集成测试](../../../test/persistence.test.ts)。

```sh
node --test "src/resource/memory-logs/*.test.ts"
```

**待讨论**　历史保留期限、回执清理和 schema 升级如何兼顾审计与旧客户端重试。
