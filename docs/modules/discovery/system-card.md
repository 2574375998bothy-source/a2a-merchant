# System Card · 发布服务入口

[模块手册](../README.md) / [发现层](README.md) · [公开入口](../../../src/discovery/system-card/index.ts) · [模块测试](../../../src/discovery/system-card/index.test.ts)

## 调用与结果

网关收到公开 GET 后把当前本机服务地址传给 `agentCard(baseUrl)`。返回值包含 `supportedInterfaces`、`securitySchemes`、`securityRequirements`、输入输出类型和 `skills`。唯一的服务绑定是 `baseUrl + "/a2a"`，使用 HTTP+JSON 和 A2A 1.0。协商技能由 [Agent Skills](agent-skills.md) 提供。

[FreshLink 独立入口](../../protocols/freshlink.md)调用 `freshCard(baseUrl)` 发布 `freshlink-negotiation` 技能。个人代理先通过 MCP 获取任务，再以 A2A 委派或修订。卡片仅公开接口信息，不含门店名单、仓内余量和路线。

## 边界与异常

卡片是按请求构造的公开元数据。它声明买家 Bearer 认证方式，不携带令牌或私人任务。`baseUrl` 取自网关检查过的主机和端口。工程升级到 v0.2 后卡片版本仍为 `0.1.0`，见 [ADR 010](../../decisions/v0.2.md#adr-010)。

## 验证

核对生成的地址、协议绑定、买家认证声明与协商技能。更换监听端口时检查返回的 URL 是否随之更新。

```sh
node --test "src/discovery/system-card/*.test.ts"
```

**待讨论**　是否需要独立于 A2A 的通用 System Card，以及如何声明多协议入口。
