# Memory & Logs · 事务、版本历史和请求回执

[模块手册](../README.md) / [资源层](README.md) · [公开入口](../../../src/resource/memory-logs/index.ts) · [模块测试](../../../src/resource/memory-logs/index.test.ts)

## FreshLink 区域仓

`openDatabase(filename, 'freshlink')` 以独立 SQLite `application_id` 标记专用库。与原工作台共用会话、任务、方案、事件和回执表结构，省去 `inventory` 与 `orders`。`MemoryLogs<FreshProposal>` 用同一事务保存待协商版本及回执。`finishNegotiation` 只补全状态仍为 `negotiating` 的当前版本。`resetFreshHistory` 要求专用标记和外层事务，任一步导入失败则历史与仓库一起回滚。

相关验证见[协议联调测试](../../../test/freshlink-http.test.ts)和[协商并发测试](../../../src/coordination/task-manager/freshlink.test.ts)。

## 原工作台的调用与结果

[openDatabase(filename)](../../../src/resource/memory-logs/database.ts) 初始化 SQLite，开启外键并设置 WAL。空库创建 schema 1，初始库存 100。已有 schema 1 直接打开，其他非零版本会报错。

| MemoryLogs 方法 | 读写范围 |
| --- | --- |
| `read`、`write` | 为回调提供事务与本次服务器时间 |
| `createRoom`、`room` | 按买家保存和查找房间 |
| `taskIds`、`task` | 买家按归属查询，商家可读取本店任务 |
| `saveProposal`、`transition` | 保存逐版快照或只更新任务当前状态 |
| `event`、`events`、`hasApproval` | 写入与查询事件，核对某任务某版本的批准 |

## 边界与异常

`write` 使用 `BEGIN IMMEDIATE`。回执键由角色、主体 ID、动作和请求 ID 组成。相同键、不同参数指纹会触发 `409 IDEMPOTENCY_CONFLICT`。相同参数重放只读取目标的当前授权视图，可能与首次响应不同。

查询事件时，买家不会取回备注和旧方案。商家可取回早期版本的创建、委派和修订快照。对外交付还需经过[共享上下文](../coordination/shared-context.md)。事务内的结果组装失败也会回滚。

## 验证

模拟结果组装异常，核对记录与回执一起撤销，同一请求可重试。重启恢复、故障注入及并发写入见[集成测试](../../../test/persistence.test.ts)。

```sh
node --test "src/resource/memory-logs/*.test.ts"
```

**待讨论**　历史保留期限、回执清理和 schema 升级如何兼顾审计与旧客户端重试。
