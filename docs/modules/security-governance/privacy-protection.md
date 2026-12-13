# Privacy Protection · 任务字段的可见范围

[模块手册](../README.md) / [安全与治理层](README.md) · [公开入口](../../../src/security-governance/privacy-protection/index.ts) · [模块测试](../../../src/security-governance/privacy-protection/index.test.ts)

## FreshLink 区域仓

`freshTerms` 逐项选取需求与报价行字段。门店只能看到自身按版本共享的条件、估价和可见条款，审批前不显示报价。`internal` 包括门店标识、分配、履约成本和调度核算，只有商家查询可见。公开目录和模型请求各自使用独立的字段白名单。

相关验证见[协议联调测试](../../../test/freshlink-http.test.ts)和[协商并发测试](../../../src/coordination/task-manager/freshlink.test.ts)。

## 原工作台的调用与结果

`visibleEvent(actor, entry)` 返回事件类型、标签、显示身份、时间和版本。`visibleTerms(actor, record)` 挑选当前方案可披露的报价和内部信息。两者都由 [Shared Context](../coordination/shared-context.md) 调用。

| 字段 | 买家 | 商家 |
| --- | --- | --- |
| `offer` | 仅待确认和已完成时可见 | 有报价时可见 |
| `internal` | 隐藏 | 可见 |
| `events[].note`、`previousTerms` | 隐藏 | 有对应数据时可见 |

## 边界与异常

旧版条款只提取需求和报价，原始审批主体 ID 与请求 ID 不写入展示事件。字段不存在时省略。任务归属在读取时检查，组装后的结果再交给[响应校验](response-validation.md)。

## 验证

用包含审批备注、历史条款和待审价格的记录对照两种角色视图，买家结果中应完全省略私有字段。

```sh
node --test "src/security-governance/privacy-protection/*.test.ts"
```

**待讨论**　新增角色或字段时，哪些信息能共享、需要摘要或应保留在商家内部。
