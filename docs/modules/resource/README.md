# 05 · 资源层

[模块手册](../README.md) · [系统调用图](../../architecture/v0.2.md) · [本层源码](../../../src/resource/)

资源层保管可查询的事实。目录公布可见选项，库存和订单记录实际业务结果，交互历史记录任务如何走到当前阶段。

| 模块 | 公开入口与职责 |
| --- | --- |
| [Open Resources](open-resources.md) | `catalog` 形成可公开的模拟商品、库存摘要与交付选项。 |
| [Protected Business Resources](protected-business-resources.md) | `BusinessResources` 管库存核减、订单落库与订单标识查询。 |
| [Memory & Logs](memory-logs.md) | `openDatabase`、`MemoryLogs` 管数据库初始化、事务、会话、任务、版本、事件和请求回执。 |

## FreshLink 的数据归属

[公开目录](open-resources.md)只加载版本化 JSON。[受保护业务资源](protected-business-resources.md)通过 `FreshResources` 查询批次、路线、运力、调度和价格授权。两者不互相导入。启动时由 `main.ts` 注入公开目录完成交叉校验。内部查询和任务版本使用同一专用 SQLite 连接，数据库中不创建工作台的单行库存与订单表。初始化、复位和表结构见[演示与数据字典](../../freshlink.md)。

## 原工作台的数据归属与事务

| 事实 | 存放位置 | 负责写入 |
| --- | --- | --- |
| 交付档位和目录价格 | 代码中的选项 | Open Resources 构造返回值 |
| 库存与订单 | `inventory`、`orders` | Protected Business Resources |
| 会话、任务与方案 | `rooms`、`tasks`、`proposals` | Memory & Logs |
| 决定、操作与回执 | `events`、`receipts` | Memory & Logs |

[main.ts](../../../src/main.ts) 用同一个 SQLite 连接组装两个存储对象。确认、扣库存、插入订单、状态变更、事件和回执在一次写事务中完成。读到批准事件只能证明商家同意了该版条款，成交应核对订单记录。
