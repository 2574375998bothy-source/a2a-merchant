# 雅基马到洛杉矶的苹果回程车

[仓库入口](../README.md) · [数据目录](../data/README.md) · [架构决定](decisions/v0.2.md#adr-015)

## 显式订单场景

`npm run backhaul:scenario -- gala-jan` 和 `npm run backhaul:scenario -- gala-feb` 各自启用一份合成车队文件和独立内存班次。外部货主按相同编号加载本方数据，旧版命令行演示继续使用 2026-09-01。详见[双端启动、可见字段与测试](scenarios.md)。

[06 本机双进程操作手册](economics/a2a-v1.md)给出一次启动、自主运行、人工处理、恢复和关闭命令，另列响应丢失及重启的实测边界。

## 浏览器协商

[控制台使用说明](../console/README.md)和[四轮操作表](../console/INTEGRATION.md)对应下表。`npm run backhaul:console` 使用内存库，`npm run backhaul:start` 使用持久库。两个模式都在根路径托管同源页面。货主携带 Bearer 和 `A2A-Version: 1.0` 请求 `GET /a2a/tasks` 可取回自己的全部任务，返回 `{tasks, totalSize, nextPageToken: ""}`，每项与按 ID 获取的 A2A 任务同形。车队通过 `GET /api/tasks` 读取审核视图。

## 运行演示

运行 `npm run backhaul:demo`，在本机临时端口启动车队服务。货主客户端发出真实 HTTP 请求。默认脚本模拟审批动作，两个版本分别授权。新进程使用新内存库，演示结束即关闭。可选参数放在 `--` 后面。

| 命令 | 可验证的结果 |
|---|---|
| `npm run backhaul:demo -- --merchant` | 在本机并排复盘双方私有测算。货主响应看不到车队成本和审批备注 |
| `npm run backhaul:demo -- --sync` | 同步模拟模型，核对同一批条款与异步模式的报价一致性 |
| `npm run backhaul:demo -- --rules` | 切回纯规则。货主自行提出月台条件，车队只按本轮条件还价或建议送审 |
| `npm run backhaul:demo -- --interactive` | 车队操作者先后审核 V2、V4。输入 y 批准，其他输入拒绝并停止 |
| `npm run backhaul:demo -- --loss` | 少卖出 10 箱，预算降至 2,140 美元，预约方案超预算，取消询价 |
| `npm run backhaul:demo -- --delay` | 两个载货段的冷机分别多运行 6 小时，V4 总价上限升到 2,550.36 美元，货主退出 |
| `npm run backhaul:demo -- --marten` | 采用 [Marten 2026 上半年混合车队估算](../data/research/README.md)，非油料每英里 2.255538 美元。整趟保本需回程基础费 3,382.79，超出预算，未预订 |
| `npm run backhaul:test` | 检查候选核价、模拟决策与回退、身份、并发订车、持久化和控制台 HTTP 接口 |

## 异步询价和多轮谈判

`npm run backhaul:console` 和 `npm run backhaul:demo` 默认采用异步模拟。持久化模式请用 `npm run backhaul:start -- --async-planning`，重启也使用同一命令，以继续处理待办。原 `npm run backhaul:start` 保留同步接口，不会领取未完成的异步作业。`--rules` 始终使用同步规则。

1. `start` 和 `revise` 仍发送完整条件。异步模式下若有可行候选，首次响应为 `planning`。本轮尚无 `offer`，货主可改约或取消，车队不能批准。
2. 轮询 `GET /a2a/tasks/{id}`，从 `artifacts[0].parts[0].data` 读取业务状态和版本。A2A 的 `TASK_STATE_WORKING` 同时适用于评估中和待审批。请按 `availableActions` 操作。评估期间更换版本就应停止等待旧结果。
3. `history` 按时间顺序包含同任务前 8 轮的条款、已发布金额、相邻价差、建议采纳情况和审核结果。当前报价单独放在顶层。完整事件保留在 `events`。货主改约后旧审批失效。
4. 模型等待超时或异常可重试，次数耗尽时回退到规则。运力失效会返回 `unavailable`，候选发生变化会返回 `planning_failed`。两个状态均可重新询价或取消。详见[异步规划与恢复](modules/coordination/task-manager.md)。

重复同一笔询价可验证记忆。首轮使用灵活到仓、自行卸货、出价留空。连续两次用新消息标识提交相同条款的 `revise`，车队将依次建议预约月台、保证月台和补充出价。重放相同消息标识只返回该任务的当前视图。

## 读取和采纳车队建议

默认启用[本地模拟模型](modules/execution/merchant-agent.md)。它按本轮出价、司机协助要求和月台选项计算建议，不调用外部服务。`npm run backhaul:console -- --rules` 和 `npm run backhaul:start -- --rules` 可切回纯规则。控制台保留手工改约，命令行演示会显示建议，并由货主脚本核对仓库承诺和私有预算。

例如 V1 原报价仍为 295,000 美分。货主读取 A2A 任务中的 `advice.suggestion`，看到 `requiresRevision: true`、预约月台的 `terms` 和上限为 255,000 美分的 `offer`。只有顶层 `offer` 对应当前版本的审批。若货主能承诺预约月台，使用新消息标识和原任务、会话标识发送以下数据。

```json
{"action":"revise","version":1,"dock":"reserved","driverAssist":false,"bidCents":245000}
```

从 `suggestion.terms` 取出条款即可，无需回传候选标识、报价或整份建议。V2 将按实时条件重算。若报价已获批准、到期或任务结束，响应不再提供上一条建议。旧库中没有建议的版本仍可读。车队可从 `internal.decision` 核对动作、来源及回退原因。

### 本次谈判

下表为 ATRI 全行业均值情境，用美元表示，接口所有金额使用整数美分。普通等候前 120 分钟免费，之后每开始 15 分钟按 12.50 美元估算，受当版封顶金额约束。模拟预订保存封顶价，不产生结算。全行业与混合车队两种成本参考都无法证明具体车辆的利润。

| 版本 | 货主承诺和要求 | 基础运费 | 固定协助费 | 等候封顶 | 最高总支出 | 操作 |
|---|---|---:|---:|---:|---:|---|
| V1 | 灵活到仓 | 2,700 | 0 | 250 | 2,950 | 未批准的报价草案，改约 |
| V2 | 预约月台，自行卸货 | 2,450 | 0 | 100 | 2,550 | 车队批准，货主还可提修改 |
| V3 | 同一预约，改为司机协助 | 2,450 | 75 | 100 | 2,625 | V2 已失效，货主继续还价 |
| V4 | 保证有月台，保留协助 | 2,400 | 75 | 75 | 2,550 | 重新批准后由货主确认，生成模拟预订 |

## 数据、假设和公式

[历史快照](../data/integrated/yakima_la.json) 以 2026-09-01 为参考日。8 月 25 日该产区农产品南下周价格为 2,400–3,000 美元，覆盖多种水果并含经纪费。代理用区间中心作起价。北上 1,050、南下 1,250 英里来自产区数据，另用城市间估算距离。演示选择 88s Fine Appearance，产地及批发参考分别为 37.45 和 41.00 美元/箱。两份报价相隔 14 天，不能证明同一批货的利润。

- **货主本地**用可售箱数 × 销售价减去全部 1,000 箱的采购成本和每箱 1 美元预留。结果只在客户端使用。货主向车队发的是本轮基础运费出价，未发送预算、采购价和损耗率。默认可售 1,000 箱。
- **车队内部**将去程净运费设为 5,000 美元，载货每程开冷机 40 小时，空驶关闭。其他增量成本、备选净贡献和整趟最低收益均设为零。调度预设已核验温区、载重、司机、路线及下一单。未核验时不提供可预订报价。
- **三段成本**分别计算北上（空 159、重 1,050）、直接空返（空 1,135）和绕行接货（空 143、重 1,250）。各段成本为总里程 × 非油料每英里成本，再加上行驶和冷机用油费用。非油料含固定分摊，油耗使用公开样本。车队无法据此确认真实利润。
- **车队基础运费下限**取上期市场低端、相对直接空返增加的成本加互斥任务净贡献、整趟成本加目标收益减去程净运费三者的最大值，向上取整到美分。固定协助费按收支相抵处理，收益不依赖等候收入。
- **谈判策略**在无出价时以行情中心起报。灵活、预约、保证月台分别允许从中心价让步至多 0、250、300 美元。车队报价不会低于自身底线。若还价太低，车队返回更高的草案，货主可继续还价或退出。

以上装载量、经营参数、月台承诺与让价、费率采用方式、特批要求及 15 分钟有效期均为演示设定。公开行情、设备样本、第三方费用和企业自主政策口径不同。本例没有实车遥测、真实采购合同、调度系统和真实支付。买方预算由演示客户端执行，外接买方须自行执行自己的授权。

## 常驻本地 API

运行 `npm run backhaul:start`，监听 `127.0.0.1:4312`。可设置 `BACKHAUL_PORT`、`A2A_BUYER_TOKEN` 和 `A2A_MERCHANT_TOKEN`。缺失的身份令牌在启动时随机生成并仅供本机使用，请勿分享。持久库为 `.local/backhaul.sqlite`，只模拟一个固定班次。成功预订后重启仍会保持占用。反复演示请用内存命令。

- 公开发现卡为 `GET /.well-known/agent-card.json`。货主使用 Bearer 令牌并带 `A2A-Version: 1.0`。发送 `POST /a2a/message:send`，Content-Type 为 `application/json`。首条请求可使用以下内容。

```json
{
  "message": {
    "messageId": "apple-inquiry-1",
    "role": "ROLE_USER",
    "parts": [{"data": {"action": "start", "dock": "flexible", "driverAssist": false}}]
  },
  "configuration": {"returnImmediately": true}
}
```

- 读取 `task.artifacts[0].parts[0].data`。后续消息在 `message` 中带上返回的 `taskId`（取 `task.id`）及 `contextId`，使用新 `messageId`。重试同一操作时保留原消息标识。还价的 `data` 例如 `{"action":"revise","version":1,"dock":"reserved","driverAssist":false,"bidCents":245000}`。传完整条款，月台可选 `flexible`、`reserved`、`guaranteed`。
- 车队使用自己的 Bearer 令牌访问 `GET /api/tasks`，审核使用 `POST /api/tasks/{id}/review`，例如 `{"requestId":"approval-2","version":2,"action":"approve","note":"已核对月台"}`。另支持 `reject` 和 `request-revision`。备注只对车队显示。
- 货主通过 `GET /a2a/tasks/{id}` 轮询。只在核对本版条款、授权和可用动作后提交 `{"action":"confirm","version":4}`。放弃则提交 `cancel` 和当前版本。确认成功后查看 `booking.id`、`booking.version` 和 `booking.runId`。已确认订单不允许直接改写。

## 模块定位

- 接入层 / Agent Gateway 与发现层 / System Card 负责独立的回程 A2A、商家审核接口和发现卡。
- 协同层 / Task Manager 管理会话、版本和原子预订，Shared Context 显式裁剪私有字段。
- 执行层 / Capability Engine 根据车队授权核算当前报价和附条件候选。Merchant Agent 从中选择协商建议。审批只经过车队身份，不允许买方代批。
- 资源层 / Open Resources 读取行情，Memory & Logs 保存任务、报价、回执和审批事件，Protected Business Resources 保证同班次只能订一次。
- 安全与治理层沿用身份、操作权限、金额授权、审计。模拟模型无权授权或预订。
