# Human Approver · 人工审批决定

[模块手册](../README.md) / [执行层](README.md) · [公开入口](../../../src/execution/human-approver/index.ts) · [模块测试](../../../src/execution/human-approver/index.test.ts)

## 调用与结果

商家从 [REST 审批入口](../../protocols/rest.md#商家审批入口)提交决定。`reviewOutcomes` 为每个动作提供下一状态、业务原因和事件标签。

| 动作 | 下一状态 | 买家后续操作 |
| --- | --- | --- |
| `approve` | `awaiting_confirmation` | 核对并确认同一版本 |
| `request-revision` | `needs_revision` | 修改需求或取消 |
| `reject` | `declined` | 当前任务结束 |

## 边界与异常

`reviewNote` 接受省略值或字符串，先检查长度上限 500，再去除首尾空白。无效输入返回 `400 INVALID_INPUT`。[Task Manager](../coordination/task-manager.md) 校验身份、版本、状态及批准额度。批准前由能力引擎复核原候选是否仍可履约，批准事件关联任务、版本和候选标识。备注仅对商家可见。批准不会扣库存，修订后旧审批不能用于新版本。

## 验证

验证三种决定对应不同状态，空备注、过长备注及去空白前的长度边界均按约定处理。

```sh
node --test "src/execution/human-approver/*.test.ts"
```

**待讨论**　多人审批、逐级额度和审批撤回需要怎样的决定记录及失效规则。
