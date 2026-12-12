# 02 · 发现层

[模块手册](../README.md) · [系统调用图](../../architecture/v0.2.md) · [本层源码](../../../src/discovery/)

个人 Agent 可以先读公开卡片，再按接口约定了解工具参数。发现层发布声明，不创建会话或执行订单。

| 模块 | 公开入口与职责 |
| --- | --- |
| [System Card](system-card.md) | `agentCard` 发布可发现地址、认证方式、协议绑定和技能。 |
| [Agent Skills](agent-skills.md) | `tools`、`negotiationSkill` 定义公开能力、参数和委派说明。 |

## 两种发现方式

- A2A 客户端公开读取 `/.well-known/agent-card.json`，由 System Card 嵌入 Agent Skills 发布的协商技能。
- MCP 客户端使用买家身份初始化后请求 `tools/list`。网关直接读取 Agent Skills 的工具描述。

增加能力时同步核对声明、[网关适配器](../access/agent-gateway.md)和[接入示例](../../protocols/README.md)。卡片与工具列表不会自动生成处理函数。
