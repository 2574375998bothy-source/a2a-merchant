# Memory & Logs · 事务、版本历史和请求回执

[模块手册](../README.md) / [资源层](README.md) · [公开入口](../../../src/resource/memory-logs/index.ts) · [模块测试](../../../src/resource/memory-logs/index.test.ts)

## 调用与结果

[openDatabase(filename, profile?)](../../../src/resource/memory-logs/database.ts) 初始化 SQLite，开启外键并设置 WAL。默认 `legacy` 使用模拟商品库，初始库存 100。`backhaul` 使用带独立应用标记和预订表的回程库。两个库都使用 schema 3，打开旧版时在同一事务中升级，保留任务、订单、预订、事件和回执。升级失败会回滚。应用标记不匹配或版本未知的库会被拒绝。升级后旧版程序无法直接读取该库。

回程业务在原班次和完整报价校验之外，将本轮已承诺条款的候选标识写入报价、批准与确认事件。附条件建议不占用审批标识。仅旧回程快照缺少 `selection` 且原事件标识为空时沿用 `null` 查询。见 [ADR 018](../../decisions/v0.2.md#adr-018)。

| MemoryLogs 方法 | 读写范围 |
| --- | --- |
| `read`、`write` | 为回调提供事务与本次服务器时间 |
| `createRoom`、`room`、`listRooms`、`closeRoom` | 按买家创建、找回和关闭房间。任务写入时触发更新最近活动时间 |
| `roomWindow` | 供已校验任务归属的会话模块读取截止与关闭时间 |
| `atomic`、`jobs` | 在短事务内领取、释放、撤回和交付同一版本的规划结果 |
| `taskIds`、`task` | 买家按归属查询，商家可读取本店任务 |
| `backhaulHistory(actor, id, version)` | 查询同一回程任务在指定版本之前的最多 9 版条款、基础运费、最高总价、建议条款和审核动作 |
| `saveProposal`、`transition` | 保存逐版快照或只更新任务当前状态 |
| `event`、`events` | 写入和查询任务事件，候选标识仅供内部核验 |
| `matchesSelection(id, version, candidateId)` | 比较该任务、该版本最后一次生成方案时记录的候选标识。找不到事件时返回 `false` |
| `hasApproval(id, version, candidateId)` | 核对同一任务、版本和候选的批准事件 |

## 边界与异常

`write` 使用 `BEGIN IMMEDIATE`。回执键由角色、主体 ID、动作和请求 ID 组成。相同键、不同参数指纹会触发 `409 IDEMPOTENCY_CONFLICT`。相同参数重放只读取目标的当前授权视图，可能与首次响应不同。

事件保存写入当时的任务状态，并从对应版本的方案快照读取 `plan.selection.candidateId` 写入 `events.candidate_id`。同步报价以 `start`、`delegate` 或 `revise` 事件为准。异步报价以随后的 `planning_finished` 事件为准。规划作业只能更新处于 `planning` 且尚无报价的当前版本。审批、确认和成交事件也记录当时的候选标识，便于核对是否沿用同一方案。

迁移时保留旧事件中缺失的状态或候选标识为空值。核对候选时，`null` 只匹配未记录标识的事件。查询商品事件时提取历史需求用于计算差异，只有商家可取回完整旧商品方案和审批备注。对外交付还需经过[共享上下文](../coordination/shared-context.md)。事务内的结果组装失败也会回滚。

回程记忆复用 `proposals` 与 `events`，不另建存储。查询按房间核验买家归属，按任务和版本取快照与该版本最后一次审核动作。同房间的其他任务不会合并。每版只取一行，重试和规划事件不占用额外轮次。查询额外保留一版用于计算首条可见历史的价差，再由 Shared Context 校验并输出最多 8 轮。历史查询不读取整份方案、成本或审批备注，读取回程事件也不再附带旧报价快照。

## 验证

模拟结果组装异常，核对记录与回执一起撤销，同一请求可重试。[迁移测试](../../../src/resource/memory-logs/rooms.test.ts)覆盖旧审批、请求回放及升级失败回滚。[候选测试](../../../src/resource/memory-logs/selection.test.ts)覆盖重复发布、同版换选及标识丢失。[回程历史测试](../../../src/resource/memory-logs/backhaul.test.ts)检查任务与身份隔离、版本上限及原有商品历史的兼容性。重启恢复、故障注入及并发写入见[集成测试](../../../test/persistence.test.ts)。

```sh
node --test "src/resource/memory-logs/*.test.ts"
```

**待讨论**　历史保留期限、回执清理和 schema 升级如何兼顾审计与旧客户端重试。

## 回程 V1

回程库按需补建 backhaul_approvals 表。V1 在同一写事务保存车队审核范围，hasApproval 额外关联本版批准人、候选和完整作用范围。旧路径仍按已有事件校验。见[运行与复核说明](../../economics/authorization-v1.md)。

V1 回程调用 `write` 时传入 `actor` 范围，事务内另查同角色同主体使用该标识的其他动作。有冲突则拒绝。确认专用身份和普通买家共用买家归属，车队审核另计。未改变表结构、商品和旧回程默认范围。见[06 重试与重启](../../economics/a2a-v1.md)。
