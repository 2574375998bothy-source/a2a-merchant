# FreshLink 区域仓 · 商家演示与数据字典

[资源层](modules/resource/README.md) · [公开目录](modules/resource/open-resources.md) · [商家资源](modules/resource/protected-business-resources.md) · [协议请求样例](protocols/freshlink.md) · [架构决定](decisions/v0.2.md#adr-011)

FreshLink 是一套虚构的区域冷链供应商数据。12 个 SKU、8 家门店、2 个区域、36 个批次和 4 个班次共用同一组报价规则。每笔询价限一个 SKU，时间为吉隆坡当地次日，金额以整数 sen 存储。演示只产生会话、报价、事件和回执，未提供下单、占用运力、扣库存或支付能力。

## 三分钟复现

从项目根目录运行，使用 Node.js 24.12 或更新的 24.x。PowerShell 如限制脚本，可将 npm 换成 npm.cmd。

```sh
npm run fresh:init
npm run fresh:check
npm run fresh:demo -- --merchant
npm run fresh:variants
```

前两个命令在本机创建并校验 `.local/freshlink.sqlite`，重复初始化保留现有记录。后两个命令用独立内存库，逐例从同一基准启动临时 HTTP 服务，走 MCP 和 A2A 后退出，结果不写入常驻演示库。去掉 `--merchant` 只看请求方可见的输出。单独复现第三例可用 `npm run fresh:demo -- yogurt --merchant`。

| 场景 | 演示时看什么 | 可复算的条件 |
|---|---|---|
| 咖啡店 | MCP 一次标准询价，06:05 到店，待店主确认 | 燕麦奶余 12 天，可用 12 箱。8 × RM38 + RM10 = RM314，无需模型 |
| 早餐店 | 6 箱估价 RM298，未达 8 箱起送量。沿原任务委派，等待调度决定 | M1 到货余 1 天，排除。M2 可用 12 箱。06:15 发车，加站 06:25–06:30，下一站由 06:35 改为 06:41，仍留 4 分钟。相比买 8 箱少支出 RM96 |
| 小卖部 | MCP 报 RM330，A2A 三轮协商到 RM296，店主须明确接受批次 | 第一轮 4 箱余 3 天、4 箱余 10 天，合计 RM282。第二轮短保限制为 2 箱后升至 RM306。第三轮保持 2 + 6，13:15 合并配送，免 RM10 运费 |

第三例中，买家少付 RM34，商家有机会售出 2 箱短保货。同一组合的新增履约成本从 RM14 降到 RM2，扣除该项成本后的金额由 RM292 增至 RM294。这里没有核算全部商品成本，也没有成交，不能据此确认利润。授权价、明确同意、履约时限和调度权限优先于降价。

### 改条件再跑

`fresh:variants` 逐一切换以下条件。每组只改变一项，便于解释结果。

| 变化 | 预期 |
|---|---|
| `stock-low`、`shelf-life` | M2 余量降至 5 箱或到货只余 2 天，6 箱标准供应不足 |
| `early-full`、`tight-stop` | 早班满载或下一站承诺提前至 06:40，商家无法申请加站 |
| `noon-full`、`low-saving` | 午班满载或只省 RM9，商家不能提供指定免运方案 |
| `short-one` | 请求样例把短保上限改为 1 箱。可行报价 RM308，样例本地判断不接受。商家始终不知道私有预算 |

## 运行常驻商家服务

`npm run fresh:start` 使用上述文件库，默认监听 `127.0.0.1:4311`。原工作台继续用 `npm start` 和 4310。可访问[公开目录](http://127.0.0.1:4311/api/catalog)与[发现卡](http://127.0.0.1:4311/.well-known/agent-card.json)。其他请求按[协议指南](protocols/freshlink.md)附带各自的 Bearer 令牌。

首次启动自动写入本机 `.local/freshlink-identities.json`，各门店与商家使用不同的随机令牌。可通过 `FRESHLINK_TOKENS` 覆盖身份映射，`FRESHLINK_PORT` 覆盖端口。不要分享身份文件。商家令牌只能查询任务，不能通过模型或 API 批准例外。

**显式重置会清除 FreshLink 的模拟任务、审批等待、事件及回执，并重装种子。** 先停止服务。PowerShell 中可运行以下示例切换常驻库场景。保持启动时的场景与库内场景相同。恢复默认时移除该变量，再执行一次重置。

```powershell
$env:FRESHLINK_VARIANT = 'tight-stop'
npm.cmd run fresh:reset
npm.cmd run fresh:start
# 停止服务后恢复基准
Remove-Item Env:FRESHLINK_VARIANT
npm.cmd run fresh:reset
```

`short-one` 仅改变请求，不能用于重置数据库。上述命令不会重置 `.local/demo.sqlite` 或 `.local/api.sqlite`。调试独立反例优先使用内存演示。

### 独立实测商家模型

默认 `rules` 模式无需网络。使用兼容 Chat Completions 的模型时，在忽略提交的 `.env.freshlink` 中填写 `FRESHLINK_BASE_URL`、`FRESHLINK_MODEL` 和 `FRESHLINK_API_KEY`。根地址包含所需的版本路径，客户端追加 `/chat/completions`。服务须支持 JSON 对象回复。

- `npm run fresh:live -- yogurt --merchant` 单独验证实时模型选择。仅在显式开启时向配置的服务发送候选公开条款。
- `npm run fresh:start -- --model` 在常驻服务开启模型协商。缺配置会拒绝启动。模型超时、越权选择、无有效返回时不会套用离线答案。
- 本机规则演示和 HTTP 测试的输出可复现。模型允许选择不同的合规候选，现场请核对实际批次和金额。标准 MCP 询价不会调用模型。

## 资源关系与披露范围

```mermaid
flowchart LR
  MCP["MCP 标准询价"] --> Task["Task Manager · 同一任务"]
  A2A["A2A 委派与修订"] --> Task
  Task --> Engine["Capability Engine"]
  Open["Open Resources · JSON"] --> Engine
  Private["Protected Business Resources · SQLite"] --> Engine
  Engine -->|标准报价| View["Shared Context · 身份视图"]
  Engine -->|合规候选| Agent["Merchant Agent"]
  Agent -->|选项编号和建议| Verify["复核版本与业务事实"]
  Verify --> View
  Task --> Log["Memory & Logs · 版本与回执"]
```

MCP 和 A2A 都可以由能力引擎核验商家事实。协议切换不授予读表权。目录公开数据详见[字段表](modules/resource/open-resources.md#目录数据字典)，受保护种子是供开发复现的虚构资料。对本地源码与数据库有直接读取权限的人能看见这些模拟数据，访问隔离针对服务调用方。多次询价可能间接推断供货情况。

| 商家表 | 关键字段和关系 | 交付边界 |
|---|---|---|
| `stores` | `id` 绑定身份，`zone` 对应公开配送区，`unload_minutes` 为卸货时长 | 不公开其他客户 |
| `inventory_batches` | `sku` 引用目录，`on_hand - reserved` 为未占用箱数，`days_left_on_arrival` 为到货剩余天数 | 只公开是否足量、报价分配的箱数和保质期 |
| `delivery_runs` | `zone + period` 唯一，`chilled` 为冷链标记，`capacity_cases - loaded_cases` 为余位 | 不公开车次和余位 |
| `delivery_stops` | `run_id + position` 定位原有站点，关联 `store_id`、到达、发车及最晚到达时间 | 只公开已获准的本店交付时间 |
| `travel_times` | `run_id + from_store + to_store` 确定有向路段，`minutes` 为行车时间 | 仅供复算插单和下游余裕 |
| `pricing_rules` | `batch_id` 绑定授权箱价、底价及短保确认要求 | 仅公开选中条款的箱价及确认要求 |
| `fulfillment_costs` | `run_id` 对应 `incremental_cost_sen`，以整笔新增配送计算 | 成本和差额仅商家可见 |
| `approval_rules` | `run_id` 约束调度例外和免运门槛 | 仅公开需审批状态和可讨论条件 |
| `freshlink_seed` | 受保护种子版本、公开目录版本与当前数据场景 | 本地初始化与复核 |

[Open JSON](../src/resource/open-resources/freshlink.v1.json) 和 [Protected JSON](../src/resource/protected-business-resources/freshlink.v1.json) 通过 SKU、配送区与版本关联。修改目录后重启加载。修改商家种子后用独立内存库验证，已有常驻数据只在显式复位时重新导入。改动 SKU、版本或数据规模时同步调整校验与测试。
