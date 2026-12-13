# Merchant Agent · 选择委派方案

[模块手册](../README.md) / [执行层](README.md) · [公开入口](../../../src/execution/merchant-agent/index.ts) · [模块测试](../../../src/execution/merchant-agent/index.test.ts)

## FreshLink 商家协商

委派后，[能力引擎](capability-engine.md)先结合公开目录与受保护资源筛选方案，按商家优先级排序。商家 Agent 的 `choose(choices)` 仅选择其中一个候选，并返回建议代码与调用统计。没有合规候选时不调用模型。标准 MCP 询价也不调用模型。

| 建议代码 | 适用条件 |
|---|---|
| `request_dispatch` | 必须调度审批，商家 Agent 只能提交申请 |
| `ask_later` | 已核实可能通过调整时段降低费用，询问对方是否愿意放宽时限 |
| `offer` | 提出当前候选，等待对方核对条款 |

`createFreshAdvisor()` 使用显式标记为 `rules` 的离线策略，选择排序第一的合规方案，模型调用与 Token 数均为零。传入 `{ baseUrl, model, apiKey, timeoutMs? }` 时启用 `model` 模式。服务根地址须包含所需版本路径，例如 `http://127.0.0.1:8000/v1`。客户端追加 `/chat/completions`，使用 Bearer 认证及 JSON 对象响应格式。远程服务须使用 HTTPS。本机 HTTP 仅限回环地址。默认超时 10 秒。

模型收到每次请求临时生成的编号、各候选对外可议的报价明细、交付时间、短保接受要求及可用建议代码。请求不含内部批次、班次、成本、授权价底线、买家身份和预算。响应只能含 `id` 与 `suggestion` 两项，必须匹配同一个候选。无权新增价格、变更库存或代替调度审批。

模型超时、调用失败或返回越界内容均拒绝采纳，不自动改用离线策略。模型回复由 Task Manager 在重新核验当前任务及资源之后使用。模型的 Token 统计取自服务端 `usage.total_tokens`，缺省值为 0，不是计费依据。

本机 `.env.freshlink` 可配置 `FRESHLINK_BASE_URL`、`FRESHLINK_MODEL` 和 `FRESHLINK_API_KEY`。使用 `npm run fresh:live` 单独实测，或用 `npm run fresh:start -- --model` 启动接入模型的服务。请勿将密钥写入目录数据、演示脚本或版本库。

## 原工作台兼容接口

只有 [Task Manager 的委派分支](../../../src/coordination/task-manager/quotes.ts)调用 `proposeTerms(assessment)`。输入是 [Capability Engine](capability-engine.md) 计算的 `Assessment`。没有例外候选时原样返回 `standard`。存在候选时选交期最短的一项，输出带 `offer`、内部依据和 `awaiting_approval` 的 `Plan`。

原工作台使用确定性规则。买家在商家批准前看不到特殊报价。确认时由能力引擎复核已选条款，无需再次选择方案。

## 验证

[FreshLink 测试](../../../src/execution/merchant-agent/freshlink.test.ts)使用独立本机 HTTP 测试服务，检查候选选择、出站数据、伪造价格、越权建议、配置错误及超时。外部模型服务须另行实测。兼容测试检查原工作台仍选择最快可行方案并保留审批条件。

```sh
node --test "src/execution/merchant-agent/*.test.ts"
```
