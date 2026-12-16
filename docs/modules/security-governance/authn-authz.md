# AuthN / AuthZ · 身份来源和角色检查

[模块手册](../README.md) / [安全与治理层](README.md) · [公开入口](../../../src/security-governance/authn-authz/index.ts) · [模块测试](../../../src/security-governance/authn-authz/index.test.ts)

## 调用与结果

`assertCredentials` 在创建网关时核对配置。`authenticate(headers, credentials?)` 返回 `Actor`，`assertRole(actor, role)` 检查角色。

| 模式 | 身份来源 | 买家与商家 ID |
| --- | --- | --- |
| 本机模拟 | `X-Demo-Role`，买家也可用演示 Bearer | `demo-buyer`、`demo-approver` |
| 双令牌 API | 两个角色分别使用配置的 Bearer | `api-buyer`、`api-approver` |

## 边界与异常

一旦设置任一令牌变量，就需要两枚不同且非空的令牌，配置不合格时网关启动失败。无效凭证返回 `401 UNAUTHENTICATED`，角色不符返回 `403 FORBIDDEN`。[会话归属](../coordination/session-room.md)和[任务查询范围](../resource/memory-logs.md)另行核对。当前认证只生成固定角色和 ID，未从令牌装载 `maxTotal`。

## 验证

核对两种身份来源相互隔离、空值和相同令牌无法启动。结合 [HTTP 测试](../../../test/http.test.ts)验证商家不能作为买家调用协议。

```sh
node --test "src/security-governance/authn-authz/*.test.ts"
```

**待讨论**　如何验证具体用户、客户端、代理和委托关系，以及授权的签发、期限和撤销。

## 回程 V1

启用授权时新增独立的确认凭证，映射到同一买家归属并标为 confirmationOnly。普通买家令牌不能执行 V1 确认。车队审核仍使用独立商家凭证。见[运行与复核说明](../../economics/authorization-v1.md)。
