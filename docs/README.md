# A2A Merchant 文档

[启动与试用](../README.md) · [产品目标与原型验收](../PROJECT.md) · [协作约定](../AGENTS.md)

## 从哪里开始

| 目的 | 文档 |
| --- | --- |
| 复现区域仓三例、验证数据边界 | [FreshLink 演示与数据字典](freshlink.md) · [FreshLink 接口](protocols/freshlink.md) |
| 了解长期设计和系统边界 | [后端概念架构](architecture/backend-architecture.md) |
| 跟踪一笔询价如何变成订单 | [v0.2 调用图](architecture/v0.2.md) · [任务状态与示例](architecture/v0.1.md#生命周期) |
| 设计或修改单个模块 | [六层、17 个模块手册](modules/README.md) |
| 接入工作台或个人 Agent | [协议总览](protocols/README.md) · [REST](protocols/rest.md) · [MCP](protocols/mcp.md) · [A2A](protocols/a2a.md) |
| 查找设计依据和兼容范围 | [架构决策 ADR 001–012](decisions/README.md) |

## 阅读当前实现

工程版本为 v0.2。对外接口保留首版兼容约定，Agent Card 和 MCP 服务仍声明 `0.1.0`。协议版本和数据库版本独立管理，详见 [ADR 010](decisions/v0.2.md#adr-010)。

概念架构描述长期目标。模块页说明当前实现。原工作台使用单商品与规则报价。FreshLink 在独立服务中提供区域仓数据、受控协商和可选的模型适配器。两个入口均使用本机测试身份，未接入真实支付。
