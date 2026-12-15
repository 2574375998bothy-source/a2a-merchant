# A2A Merchant 文档

[启动与试用](../README.md) · [产品目标与原型验收](../PROJECT.md) · [协作约定](../AGENTS.md)

## 从哪里开始

[美国西海岸冷链回程车演示与报价版本](backhaul.md) · [行情数据](../data/README.md)

| 目的 | 文档 |
| --- | --- |
| 复核 Gala 订单和双方价格边界 | [历史快照与合成订单](scenarios.md) · [经营研究](economics/README.md) · [离线经济模型与测试](economics/economic-model.md) |
| 了解长期设计和系统边界 | [后端概念架构](architecture/backend-architecture.md) |
| 跟踪一笔询价如何变成订单 | [v0.2 调用图](architecture/v0.2.md) · [任务状态与示例](architecture/v0.1.md#生命周期) |
| 设计或修改单个模块 | [六层、17 个模块手册](modules/README.md) |
| 接入工作台或个人 Agent | [协议总览](protocols/README.md) · [REST](protocols/rest.md) · [MCP](protocols/mcp.md) · [A2A](protocols/a2a.md) |
| 查找设计依据和兼容范围 | [架构决策索引](decisions/README.md) · [候选标识与审批](decisions/v0.2.md#adr-016) |

## 阅读当前实现

工程版本为 v0.2。对外接口保留首版兼容约定，Agent Card 和 MCP 服务仍声明 `0.1.0`。当前模拟商品库使用 schema 3。协议和存储的变更见 [v0.2 决策记录](decisions/v0.2.md)。

概念架构描述长期目标。模块页说明当前实现，单独列出尚未实现或需要讨论的部分。现阶段使用本机模拟身份、单商家库存和确定性报价，尚未接入真实支付或外部模型。
