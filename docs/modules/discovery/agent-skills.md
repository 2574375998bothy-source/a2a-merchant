# Agent Skills · 声明工具和协商技能

[模块手册](../README.md) / [发现层](README.md) · [公开入口](../../../src/discovery/agent-skills/index.ts) · [模块测试](../../../src/discovery/agent-skills/index.test.ts)

## 调用与结果

`tools` 提供 MCP 工具名称、说明和 `inputSchema`。`negotiationSkill` 是卡片中 ID 为 `negotiate` 的技能，说明如何发起、委派、修订和确认任务。

| 工具 | 必填参数 |
| --- | --- |
| `catalog`、`list_rooms` | 无 |
| `open_room`、`get_room` | 分别为 `requestId`、`roomId` |
| `close_room` | `roomId`、`requestId`，仅在买家同意取消该会话全部未完成任务时使用 |
| `quote` | `requestId`、`roomId`、`quantity`、`budget`、`maxDays` |
| `get_task` | `taskId` |
| `confirm`、`cancel` | `taskId`、`requestId`、`version` |

## 边界与异常

工具定义是静态声明，不存储身份与业务状态。[MCP 适配器](../../../src/access/agent-gateway/mcp.ts)按名称分发并拒绝未声明参数。需求数值和版本由[协同层输入检查](../../../src/coordination/task-manager/inputs.ts)再次校验。标准询价提示升级时，仍需买家明确委派。

## 验证

核对九个工具的参数、[A2A 局部修订与恢复旧版需求](../../protocols/a2a.md)说明和确认操作的版本要求。联调时对照 [MCP 调用示例](../../protocols/mcp.md)，确保每项声明都能找到处理方法。

```sh
node --test "src/discovery/agent-skills/*.test.ts"
```

**待讨论**　是否为每项技能提供独立的流程说明、示例和升级条件，并自动检查声明与处理方法是否一致。
