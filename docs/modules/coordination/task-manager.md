# Task Manager · 任务编排与版本控制

[模块手册](../README.md) / [协同层](README.md) · [公开入口](../../../src/coordination/task-manager/index.ts) · [模块测试](../../../src/coordination/task-manager/index.test.ts)

## 调用与结果

三个协议适配器通过 `Merchant` 调用 `TaskManager`。构造时注入共用一个数据库连接的 MemoryLogs 和 BusinessResources。构造器的第四个可选参数是同步读取服务选项的函数，默认使用[模拟商品目录](../resource/open-resources.md)。询价、规划、批准和确认均从该来源获取当时的服务选项。

| 方法 | 结果与状态变化 |
| --- | --- |
| `catalog`、`open`、`rooms`、`room` | 组合公开目录与库存，创建、找回或恢复买家会话 |
| `closeRoom` | 结束房间，在同一事务中取消未结束任务并撤回规划作业。保留成交、取消和拒绝记录 |
| `list`、`get` | 按身份读取任务，计算过期状态，再交给 [Shared Context](shared-context.md) |
| `start` | 标准路径需要房间，直接委派可自动建房。首次方案为 v1 |
| `delegate`、`revise` | 沿用任务 ID 并创建下一版。委派改用 delegated，修订保留原路径 |
| `review` | 按[人工审批](../execution/human-approver.md)结果迁移状态，记录当前版本的决定 |
| `confirm`、`cancel` | 前者调用能力引擎核验与提交，后者结束当前任务 |

[输入检查](../../../src/coordination/task-manager/inputs.ts)限制数量 1–100、总预算 1–1,000,000 元、交期 1–30 天，均取整数。[报价分派](../../../src/coordination/task-manager/quotes.ts)先计算可行条件，仅在委派路径调用商家代理。

## 边界与异常

[Memory & Logs](../resource/memory-logs.md) 在事务内先查回执。新操作重新读取当前记录、核对版本和[操作权限](../security-governance/policy-enforcement.md)，再更新状态及审计。旧版请求返回 `STALE_VERSION`。已完成任务以相同版本再次确认，返回既有结果。

任务当前状态与保存的方案状态分开。批准后任务可进入 `awaiting_confirmation`，原方案仍标记为需要审批。批准和确认前先核对报价事件中的候选标识，再由[能力引擎](../execution/capability-engine.md)按实时服务选项和库存复核。例外成交需要同一任务、版本和候选的批准。读取时计算报价和会话是否到期。会话关闭或过期后，双方均不能变更任务。

## 冷链回程

[订单场景](../../scenarios.md)下占用检查、异步复核、审批及预订使用同一场景班次。报价时限来自车队合成授权，受会话截止约束。旧例继续使用固定班次和 15 分钟报价时限。

[BackhaulManager](../../../src/coordination/task-manager/backhaul.ts) 对每次新的 `start` 和 `revise` 计算当前候选和附条件候选。货主提交完整条款才能采纳建议。批准和确认都重新核价、比对原始报价事件的候选标识。确认还要求同任务、同版本和同一候选的批准。重放、审批及确认均不重新请求决策。

`createBackhaul(db, { planning: {} })` 使用异步模拟模型。可注入 `planning.decide(input, signal)` 返回 `Promise<string>`，输出契约见 [Merchant Agent](../execution/merchant-agent.md)。省略 `planning` 保留同步调用。`agent: 'rules'` 始终同步处理。控制台和持久化服务的启动方式见[回程场景](../../backhaul.md)。

| 阶段 | 回程任务的行为 |
| --- | --- |
| 受理 | 班次不可用或调度未核实，直接返回 `unavailable`。其余异步请求原子保存条款、候选标识集合、作业、事件和回执，返回 `planning`，不交付本轮报价 |
| 领取 | [回程规划器](../../../src/coordination/task-manager/backhaul-planner.ts) 校验领取标识、版本、状态、会话和有效期。重算所有候选，从 Shared Context 获取同任务的前 8 轮摘要 |
| 决策 | [共用执行器](../../../src/coordination/task-manager/worker.ts) 在事务外调用模拟模型，每实例最多同时等待 4 个作业。默认单次 30 秒、最多 2 次，配置同下方商品规划。回调收到中止信号后应停止工作 |
| 回写 | 再核对领取权、版本、会话、原有效期及全部候选。运力被占用时返回 `unavailable`。即使只有附条件方案改变，也进入 `planning_failed`，允许改约或取消。成功写入同版报价和 `planning_finished` 事件后进入 `awaiting_approval` |
| 回退 | 超时和异常在次数上限内重试，耗尽次数后用当前条件的纯规则建议。非法模型响应立即回退。回退仍需审批，保留原报价期限 |
| 撤回与恢复 | 改约或取消先删除旧作业，提交后中止本机回调。停机调用 `stop()` 释放领取且不消耗该次尝试。异常退出后可在租约到期时恢复。必须用同一持久库和异步模式重启 |

调用 `await manager.settle()` 可等待当前实例的活跃决策结束，不能替代其他实例的租约等待。测试见[跨模块恢复与故障验证](../../../test/backhaul-planning.test.ts)。

## 修订与恢复

`revise` 只需提交至少一个有效需求字段。例如 v2 仅传入 `budget`，生成的 v3 会继承 v2 的数量和交期。也可提交 `{ "requestId": "restore-4", "version": 3, "restoreVersion": 1 }`，以同一任务 v1 的需求创建 v4。它沿用当前办理路径并按最新资源重新评估，不能复用旧报价、审批或有效期。原始字段组合用于幂等比较，同一请求重放不会在更新后的需求上重复应用。

## 通用商品异步选择

运行 `npm start -- --async-planning` 可用本地规则验证。默认启动仍同步选择。程序调用时，向 `createMerchant(db, clock, options)` 传入第三个参数以启用异步模式。空对象使用按交期排序的首个可行特例。

可注入异步 `decide(context, choices, signal)`。每个选项包含 `candidateId`、`service`、`total` 和 `days`。回调返回本轮候选标识或从 0 开始的序号。序号仅用于定位本次快照中的候选。回调不能执行订单或代替审批。服务关停前调用 `stop()`，测试用 `await settle()` 等待本实例正在执行的评估。

| 阶段 | 保护措施 |
| --- | --- |
| 入队 | 标准询价和可以直接确定的结果立即返回。只有明确委派且存在特例候选时才返回 `planning`，作业、任务、事件和请求回执原子写入 |
| 领取 | 一个实例最多同时评估 4 个任务。领取时读取当前版本、候选和[授权上下文](shared-context.md)，随后提交事务，释放数据库写锁 |
| 选择 | 默认单次上限 30 秒，最多 2 次。可配置 `timeoutMs`（1–900000）和 `maxAttempts`（1–5）。调用抛错和超时可重试，非法序号或未知候选标识直接失败 |
| 回写 | 复核领取标识、版本、状态、会话和有效期。重新评估后按原候选标识匹配，禁止改用同价替代品或自动切换到新标准报价。有效特例进入 `awaiting_approval`，保留原 15 分钟期限。缺货返回 `unavailable`，目录中重复的候选会使该次规划失败 |
| 撤销 | 修订、取消、关闭先在事务中撤回旧作业，再向本地回调发出中止信号。即使外部执行无法中断，迟到响应也不能修改当前任务 |
| 恢复 | 使用同一库和同一异步配置重启。正常停机会释放作业且不消耗重试名额。异常退出后，在单次上限加 1 秒的领取期限到达后重新领取，已开始的尝试计入上限。回调可能重复执行，必须避免副作用 |
| 失败 | `planning_failed` 允许买家修订重试或取消。对外只记录错误类别，不保存外部错误原文。A2A 状态映射见[协议手册](../../protocols/a2a.md) |

仅同步模式不会领取先前异步模式留下的作业。若改用外部模型，重启时须重新提供同一选择器。队列持久化保存任务与尝试次数，不能恢复外部模型进程的内部状态。

## 验证

验证重放委派不重启审批时限。[报价测试](../../../src/coordination/task-manager/quotes.test.ts)覆盖折扣和委派边界，[生命周期测试](../../../test/service.test.ts)覆盖多任务、改版、取消和确认。

```sh
node --test "src/coordination/task-manager/*.test.ts"
```

跨模块验证覆盖[协议接力](../../../test/coordination-http.test.ts)、[会话关闭及回滚](../../../test/coordination-room.test.ts)和[跨连接重启恢复](../../../test/coordination-recovery.test.ts)。调度上限为 MVP 初值，后续按实际等待时间、失败率和外部调用成本调优。

## 回程 V1

车队 V1 在提交报价、规划复核、审批和确认时核验档案。确认另核专用身份、完整报价摘要、有效期、本版审批和预订权。普通货主视图保留修订和取消。见[运行与复核说明](../../economics/authorization-v1.md)。

[06 双进程](../../economics/a2a-v1.md)在协商模式为每个 BackhaulManager 分配新实例标识。V1 回程写入要求按角色与主体跨动作核对回执。过期、候选、授权及班次检查仍由同一写事务执行。货主本机的自动推进不会作为一个新动作发给车队。
