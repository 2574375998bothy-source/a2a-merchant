# 01 · 接入层

[模块手册](../README.md) · [系统调用图](../../architecture/v0.2.md) · [本层源码](../../../src/access/)

从 HTTP 请求找到具体业务操作。接入层负责检查请求和转换消息，业务状态由[协同层](../coordination/README.md)维护。

| 模块 | 公开入口与职责 |
| --- | --- |
| [Agent Gateway](agent-gateway.md) | `gateway`、`protocol` 负责同源检查、解析、路由和错误映射。REST、MCP、A2A 适配器分文件维护。 |

## 选择入口

| 请求 | 授权范围 | 后续处理 |
| --- | --- | --- |
| 读取 Agent Card | 公开 | [System Card](../discovery/system-card.md) |
| 读取 `/api/catalog` | 公开 | Task Manager 汇合库存与目录 |
| [REST](../../protocols/rest.md) 会话与任务 | 买家或商家，按操作限制 | [Task Manager](../coordination/task-manager.md) |
| [MCP](../../protocols/mcp.md) 和 [A2A](../../protocols/a2a.md) | 买家，包括 MCP 的目录工具 | 工具说明来自发现层，业务操作调用 Task Manager |

商家审批走 REST。网关只在模拟模式下提供工作台静态文件。
