# Task Manager · 任务编排与版本控制

[模块手册](../README.md) / [协同层](README.md) · [公开入口](../../../src/coordination/task-manager/index.ts) · [模块测试](../../../src/coordination/task-manager/index.test.ts)

## FreshLink 区域仓

`FreshTaskManager` 使用门店身份查询资源，`quote` 接受 SKU、箱数和次日收货时限。`delegate`、`revise` 沿用任务、保存当前轮获准条件并增加版本。模型在事务外运行。可见状态 `negotiating` 需轮询，`awaiting_approval` 等待调度，`awaiting_confirmation` 等待店主，`unavailable` 表示当前条件无方案。资源失效或模型失败返回 `needs_revision`。有效期 15 分钟，过期后须重新询价。取消、旧版本和超时均阻止回写。演示没有后台持久队列，进程意外中断时可对仍有效的待协商任务提交新修订。

相关验证见[协议联调测试](../../../test/freshlink-http.test.ts)和[协商并发测试](../../../src/coordination/task-manager/freshlink.test.ts)。

## 原工作台的调用与结果

三个协议适配器通过 `Merchant` 调用 `TaskManager`。构造时注入共用一个数据库连接的 MemoryLogs 和 BusinessResources。

| 方法 | 结果与状态变化 |
| --- | --- |
| `catalog`、`open`、`room` | 组合公开目录与库存，创建或恢复买家会话 |
| `list`、`get` | 按身份读取任务，计算过期状态，再交给 [Shared Context](shared-context.md) |
| `start` | 标准路径需要房间，直接委派可自动建房。首次方案为 v1 |
| `delegate`、`revise` | 沿用任务 ID 并创建下一版。委派改用 delegated，修订保留原路径 |
| `review` | 按[人工审批](../execution/human-approver.md)结果迁移状态，记录当前版本的决定 |
| `confirm`、`cancel` | 前者调用能力引擎核验与提交，后者结束当前任务 |

[输入检查](../../../src/coordination/task-manager/inputs.ts)限制数量 1–100、总预算 1–1,000,000 元、交期 1–30 天，均取整数。[报价分派](../../../src/coordination/task-manager/quotes.ts)先计算可行条件，仅在委派路径调用商家代理。

## 边界与异常

[Memory & Logs](../resource/memory-logs.md) 在事务内先查回执。新操作重新读取当前记录、核对版本和[操作权限](../security-governance/policy-enforcement.md)，再更新状态及审计。旧版请求返回 `STALE_VERSION`。已完成任务以相同版本再次确认，返回既有结果。

任务当前状态与保存的方案状态分开。批准后任务可进入 `awaiting_confirmation`，原方案仍标记为需要审批，供[能力引擎](../execution/capability-engine.md)核对同版审批。过期在读取时计算，无后台定时任务。

## 验证

验证重放委派不重启审批时限。[报价测试](../../../src/coordination/task-manager/quotes.test.ts)覆盖折扣和委派边界，[生命周期测试](../../../test/service.test.ts)覆盖多任务、改版、取消和确认。

```sh
node --test "src/coordination/task-manager/*.test.ts"
```

**待讨论**　公开目录与简单查询是否需要独立入口，以及未来耗时规划如何在事务外执行并在回写时复查版本。
