# 商家控制台 · 前后端对接说明

本目录是商家控制台的高保真前端原型。它独立运行，不改动 `src/` 和 `web/`。所有数据目前都是编造的演示数据，不含任何真实个人或商业信息。后端对接全部集中在 `src/api-adapter.js`，界面代码不直接发请求。

## 目录

| 文件 | 作用 |
| --- | --- |
| `index.html` | 构建产物，双击即可打开 |
| `src/console.src.html` | 界面、样式、演示数据和页面逻辑 |
| `src/api-adapter.js` | 唯一的后端接入层：请求封装、状态映射、占位接口 |
| `src/shop.js` | three.js 杂货店 3D 模型 |
| `src/fx.js`、`src/ui2.js` | 动效面板；拉绳主题切换、设置和多语言 |
| `vendor/three.min.js` | three.js r160（MIT） |
| `build.py` | `python3 build.py` 把以上文件合成 `index.html` |

默认运行在演示数据上。地址加 `?api=live` 后，适配层会改为读取同源后端。读取界面的挂载点在 `console.src.html` 中 `let S=fresh()` 下方，目前是注释状态，等数据字段齐全后再打开。

## 0.2.0 起对接回程车后端（4312）

| 前端位置 | 后端接口 |
| --- | --- |
| 审批、订单列表 | 车队令牌 `GET /api/tasks`，用 `API.mapBackhaul` 转换 |
| 批准 / 拒绝 / 补充信息 | `POST /api/tasks/{id}/review`，传 `requestId`、`version`、`action`（approve / reject / request-revision）和 `note` |
| 系统卡片 | `GET /.well-known/agent-card.json` |
| 分屏演示的货主一侧 | `POST /a2a/message:send`（start / revise / confirm / cancel）、`GET /a2a/tasks/{id}` |

下文是 0.1.0 时针对 FreshLink 和 4310 写的对照，保留作参考。

## 已能对齐的接口（0.1.0，FreshLink / 4310）

| 前端位置 | 后端接口 | 说明 |
| --- | --- | --- |
| 订单列表、审批列表、概览动态 | `GET /api/tasks`、`GET /api/tasks/{id}` | 4310 和 4311 都有。`API.mapTask` 把后端任务转换成前端字段 |
| 审批卡：批准 / 拒绝 / 补充信息 | `POST /api/tasks/{id}/approve`、`/reject`、`/request-revision` | 只在 4310 工作台。需传 `requestId` 和当前 `version`。补充信息对应 `request-revision`，附 `note` |
| 按钮是否显示 | 任务的 `availableActions` | 前端按此渲染按钮，不自行判断 |
| 服务 · 系统卡片 | `GET /.well-known/agent-card.json` | 可直接替换右侧 JSON |
| 服务 · 工具 | MCP `tools/list` | 需要买家令牌，后续可改为公开只读接口 |
| 会话详情 | `GET /api/rooms/{id}` | 只在 4310 |
| 金额 | FreshLink 使用整数 sen | 适配层统一格式化为 `RM xx.xx` |

### 状态映射

| 后端 status | 前端分栏 |
| --- | --- |
| negotiating、needs_revision、escalation_suggested | In progress（处理中） |
| awaiting_approval | Waiting（等待中，同时进入审批页） |
| awaiting_confirmation | Resolved（已解决，等对方确认） |
| completed、cancelled、expired、declined、unavailable | Closed（已关闭） |

## 待讨论的差异

1. **场景不一致。** 前端演示的是社区杂货店，客户 Agent（Aria、Juno 等）和供应商 Agent 向店铺发请求。后端 FreshLink 是区域冷链仓，门店作为买家向仓库询价。两者结构相同，都是商家 Agent 对接多方 Agent，但商品、单位和 3D 模型的含义不同。需要组内确定比赛演示用哪一个。
2. **两套后端。** 4310 能审批，但只有一款商品、金额是人民币。4311 有多轮协商和马币，但商家只能查询，没有审批接口。前端的审批页需要 4311 增加审批入口，或者演示时接 4310。
3. **逐轮报价。** 前端的协商卡片和回放显示每一轮的价格。FreshLink 任务的 `events` 只有类型、标签、时间和版本，没有每轮报价。建议在商家视图的事件里附带该版本的 `offer`，类似 4310 的 `previousTerms`。
4. **托管与安全策略。** 网关只托管 `web/` 下的 4 个固定文件，并发送 `Content-Security-Policy: default-src 'self'`，同时校验 Origin。本原型使用内联脚本、78 处内联样式、Google Fonts 和一处 data 图片，直接放进网关会被拦截。可选做法如下：
   - 网关增加 `/console/` 路由，并放宽 `style-src 'unsafe-inline'`；
   - 前端拆分外部脚本、本地托管字体、去掉内联样式；
   - 开发时用本地代理转发 `/api`，并去掉 Origin 头。
5. **暂无后端接口的页面。** 下表中的页面先使用演示数据。`api-adapter.js` 已留好同名占位函数，调用时会返回 `NOT_IMPLEMENTED`。

| 前端页面 | 占位函数 | 需要的数据 |
| --- | --- | --- |
| 服务 · Agent 权限滑块 | `getLimits`、`setLimits` | 自动折扣上限、最晚配送、单笔上限 |
| 动态 · 完整日志、安全 | `auditLog` | Audit 模块的记录，包括被拦截的请求 |
| 3D 热点 · 库存 | `inventory` | 商家可见的库存摘要 |
| 概览数字 | `stats` | 今日营收、处理量等 |
| 服务 · 试一个请求 | `routePreview` | 只判断路由、不执行的预检接口 |
| 实时动态 | `events` | SSE 推送，替代轮询 |
