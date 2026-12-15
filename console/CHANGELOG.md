# 更新日志 · Merchant Console

## 联调版 · 2026-12-15

- 通过回程网关连接货主和车队。询价、修改、审核、确认和取消使用真实 HTTP 响应。
- 用任务列表和事件替代样例运单、定时动态及自动审批。演示登录改为分角色令牌。离线入口提供启动说明。
- [启动与回归](INTEGRATION.md)列出内存库、持久库和四轮操作。

本文件记录 `console/` 前端原型的变更。后端变更不在此记录。

## 0.5.1 — 2026-12-15
### Changed
- Removed the floating "FX · 23 effects" button in the bottom-left corner. Current effect settings are unchanged; the effects panel can still be opened from Settings → Effects panel.

## 0.5.0 — 2026-12-15
### Added
- Demo sign-in screen (name, company, role; no password). The account is kept in this browser only (localStorage, falls back to sessionStorage/memory). "Continue with demo account" signs in as Alex Chen in one click.
- The overview greeting uses the signed-in user's first name; editing the name in the greeting updates the account.
- Settings panel shows the signed-in account and a Sign out button.
- Language switch (EN / 中文 / BM) on the sign-in screen; all new strings translated.
### Notes
- This is not real authentication. Production would need a hosted identity provider plus backend sessions and role checks.

## 0.4.6 — 2026-12-15
### Fixed
- Live activity: approval card buttons are now always visible (no hover reveal), and the feed no longer re-renders while the pointer is over it, so clicks land where expected.
- Grouped tool-call stacks keep their expanded state (stable key).
- Thread link "Open" was mistranslated as “未预订”; renamed to "Details" (详情 / Butiran).
### Changed
- View switcher: sliding pill indicator and a blur/scale cross-fade between Fleet / Shipper / Split (View Transitions API, falls back to instant switch; respects reduced motion).
- Shipper view redesigned: gradient backdrop, glass header with online dot, empty state with suggestion cards, pill-shaped composer, larger bubbles.

## [0.4.5] - 2026-12-15

### 变更
- 中文翻译整体重写，约 380 条，改为物流行业的规范表述。主要术语统一为：
  - backhaul → 回程单 / 回程货；run → 车次；book → 订车；
  - flexible / reserved / guaranteed dock → 随到随卸 / 预约卸货 / 保证卸货位（原“灵活/预约/保证月台”难以理解）；
  - wait cap → 等候费上限；fleet floor → 车队最低价；lane centre → 线路参考价；
  - V1–V4 → 第 1–4 版（报价）；fleet owner → 车队负责人；agent card → Agent 名片；
  - 人称统一用“您”。
- 动态生成的中文句子同步改写，包括还价结果、批准提示、订车确认、事件记录。

### 修复
- 动效按钮显示“23 undefined”。
- 会话页“由…创建”语序错乱。
- 工具调用名称未翻译。
- “请求测试”结果中的金额高亮把句子拆成多行。

## [0.4.4] - 2026-12-15

### 变更
- 问候语移出卡片，作为页面抬头单独显示：
  - 上方显示当天日期，按界面语言格式化；
  - 问候语带车队老板的名字，例如“Good morning, Alex”；
  - 名字可以直接点击修改，会被记住；
  - “Agent 在线”状态放在抬头右侧。
- 3D 卡片顶部改为一行“明日班次：西雅图 → 雅基马 → 洛杉矶”。
- 修正概览页左右两列高度不一致造成的大段空白：沙盘区域改为更宽的比例（约 2:1），模型相应放大，两列底部对齐。

## [0.4.3] - 2026-12-15

### 修复
- 花体问候语与上方日期行重叠的问题（中英马三种语言）：加大行高和上边距，字体上伸部分不再被截断。

### 变更
- 卡片入场动效改为左右快速滑入：
  - 左侧卡片从左边进，右侧卡片从右边进，居中的卡片左右交替；
  - 时长 0.55 秒，带淡入和轻微模糊，依次错开 0.045 秒；
  - 打开页面和切换页面时触发。

## [0.4.2] - 2026-12-15

### 变更
- 概览决策卡删除三个条件小标签，只保留货主、最高总价和操作按钮。
- 界面用语改为规范的业务表述（中英马三语同步），例如：
  - "N 项决定需要你处理" → "待审批：N 项"
  - "看 Agent 是怎么谈到这一步的" → "查看谈判详情"
  - "Agent 处理 / 交给你" → "自动批准 / 需人工审批"
  - "让 Agent 处理 N 个等待中的报价" → "自动批准 N 项符合权限的报价"
  - "Agent 可以自己预订的范围" → "自动审批权限"
  - "输入货主 Agent 可能会问的话" → "模拟货主请求"
  - 统计项改为"明日回程班次 / 当前最高报价 / 待审批"
  - 其余还有"拟定方案""货主要求""与上次审批相比的变更""展开谈判记录（共 4 轮）"等
- 问候语改为按当地时间显示：早上好 / 中午好 / 下午好 / 晚上好（英文和马来语同样）。英文使用花体 Great Vibes，中文使用马善政毛笔楷书。

## [0.4.1] - 2026-12-15

### 变更
- 句子中的高亮只保留金额，商户名、地点、数量、条款、版本号不再标注。
- 标注方式从色块背景改为：等宽数字、加粗、品牌绿，加一条半透明下划线。
- 价格对比行（车队底价 ≤ V4 最高总价 ≤ V1 最高总价）三格样式统一，去掉 V4 的绿色描边和底色，也去掉 V1 标签的琥珀色。

## [0.4.0] - 2026-12-15

### 变更
- 审批卡只保留做决定需要的信息：
  - 最终条件、最高总价，以及与车队底价的对比；
  - 新增"和你上次批准的相比"说明，例如 V2 已批准、V4 改了什么、价格为何不变。
- V1–V4 的谈判过程默认收起，点"查看谈判记录（4 轮）"展开。订单详情页仍完整显示，便于事后复盘；分屏演示不变。
- 固定句式里的填入值自动高亮，中英马三种语言都生效。按类型着色：
  - 金额：绿；
  - 商户 / Agent 名：紫；
  - 地点和数量：蓝；
  - 月台、司机协助等条款：琥珀；
  - 版本号和编号：等宽灰底。
- 高亮覆盖的位置：方案、理由、事件记录、实时动态、提示、演示字幕、聊天消息、"试一个请求"的结果。

## [0.3.3] - 2026-12-15

### 变更
- 谈判轮次卡片改为款式 D：深色实底加一圈细渐变描边，最终方案的边框是缓慢旋转的彩色光环。浅色模式改为白底灰描边。
- 顶部导航字体从 Space Grotesk 改为 Geist。
- 页面标题和决策卡标题改用 Sora。
- 价格、统计数字和编号徽标改用等宽的 Geist Mono，数字对齐。
- 正文改用 Onest。
- 小标签和编号（全大写字、T-4104 这类 ID、表头）改用 Geist Mono。
- 中文统一用思源宋体（Noto Serif SC），作为所有英文字体的中文后备字体。

## [0.3.2] - 2026-12-15

### 变更
- 概览主视觉固定为 3D 路线沙盘；移除 2D 地图和 3D 卡车两个备选方案及切换按钮。

## [0.3.1] - 2026-12-15

### 变更
- 分屏演示顶部的步骤标签改成一条链式流程图：
  - 七个节点由一条进度线连起来，进度线平滑延伸，末端有发光点；
  - 当前步骤放大并有脉冲光圈，已完成的步骤会画出对勾；
  - 流程图不随消息刷新重建，所以切换是连续动画。
- 分屏演示的聊天内容：只有新出现的消息、报价卡和标签会带模糊淡入动画，旧内容不再重复播放。
- 谈判轮次卡片去掉顶部彩色边框，改为液态玻璃样式，用小圆点区分车队（绿）和货主（琥珀）。最终方案卡带浅绿色光晕。卡片之间的箭头去掉。
- 演示中的步骤小标签同样改为玻璃样式。
- 右上角设置面板改为高不透明度的磨砂底，深浅色模式下都清晰可读。

## [0.3.0] - 2026-12-15

### 变更
- 概览页信息精简，只保留车队老板一眼要看的内容：
  - 明天的回程是否已订；
  - 当前最好的报价（对比空车回程的 $0）；
  - 有几件事等你处理。
- 决策卡只显示货主、最高总价、三个关键条件和三个按钮。完整的谈判过程收进"How the agent got here"链接。
- 去掉请求数、工具调用数、实时滚动条和章节编号；实时动态最多显示 4 条。
- 概览主视觉可在三种方案之间切换：3D 路线沙盘、2D 西海岸地图（附"为什么接回程货"的里程对比）、3D 冷藏卡车特写。选择会被记住。
- 去掉谈判卡片的回放条，四轮谈判直接依次展开。
- 动态页和服务页的子标签切换增加过渡动画：下划线滑动，内容按方向滑入，卡片依次浮现。
- Agent 权限滑块：
  - 改为连续拖动，拖动时只刷新右侧结果，不再整页重绘；
  - 每项都可以直接输入金额，超出范围时滑块范围自动扩大；
  - 默认范围加大。
- 补齐新场景的中文和马来语翻译，包括动态生成的文案（还价结果、批准提示、日志事件等）。
- 动效从 27 种减到 23 种：删除磁吸导航、实时滚动条、成功礼花、结果光环。3D 悬停倾斜改为默认开启。
- 重做光标光晕：更大、更柔，鼠标停下后会淡出。
- 重做扫光：改成低对比度、宽幅的柔和光泽，鼠标移入时缓慢掠过一次。

## [0.2.0] - 2026-12-15

前端场景对齐后端新的"美国西海岸冷链回程车"（`docs/backhaul.md`）。车队是商家，苹果货主的 Agent 是买方。全部数据仍为演示数据，数字取自后端文档的 V1–V4 谈判表和演示变体。

### 变更
- 概览页：杂货店 3D 模型换成西海岸路线沙盘。
  - 西雅图 → 雅基马（空驶 143 mi）→ 洛杉矶（载货 1,250 mi）；
  - 紫色虚线是"不接回程单、直接空车回洛杉矶"的 1,135 mi；
  - 冷藏车按路线行驶，审批通过后自动出发；
  - 热点有西雅图、雅基马货源、洛杉矶配送中心月台条款、冷藏车、车队 Agent 发现卡。
- 审批：Ridgeline Fruit 的 V1–V4 谈判（灵活月台 → 预约月台 → 加司机协助 → 保证月台）。
  - 新增第二个货主 Tallgrass 抢同一班车；
  - 批准其中一个，另一个自动撤回（同班次只能订一次）。
- 订单页更名为 Loads，任务改为回程询价，包括后端的三个演示变体：
  - 少卖 10 箱后预算不足；
  - 冷机多跑 6 小时；
  - 改用 Marten 成本模型。
- Agent 关系图和安全页：改为货主、车队，以及对应的拦截规则：
  - 不泄露车队底价；
  - 自动剔除内部字段；
  - 只能预订已批准的版本。
- Agent 权限：滑块改为"自动预订的最低基础运费"、"等候费封顶"、"保证月台最大让价"。
- 试一个请求：按月台类型、司机协助和出价计算还价，示例与后端规则一致。
- 系统卡片、技能、工具：改为后端回程车的 A2A 接口和审核接口。
- 分屏演示：货主 Agent Rowan 走完 V1 → V4 → 车队批准 → 确认预订 → 卡车出发。
- `api-adapter.js`：
  - 新增回程车任务映射 `mapBackhaul`；
  - 审批改为调用 `POST /api/tasks/{id}/review`。

### 已知限制
- 新场景的中文和马来语翻译尚未补全，切换语言时部分文字仍显示英文。
- 逐轮报价仍需后端在事件里附带每一版的 offer，才能用真实数据画出谈判卡片。

## [0.1.0] - 2026-12-14

首次提交商家控制台前端原型。独立目录，不改动 `src/` 和 `web/`。全部数据为编造的演示数据。

### 新增
- 五个页面：概览、审批、订单、动态、服务。使用 hash 路由，订单和会话有详情页，详情页带返回按钮。
- 概览：three.js 杂货店 3D 模型，可 360° 旋转。模型上有可点击热点（库存、冷柜、送货车、招牌、收银台），实时动态与 3D 气泡联动。
- 审批：决策卡，支持批准、拒绝和补充信息。补充信息在卡片内提问，卡片不会消失。协商过程用轮次卡片和汇总行展示。
- 订单：表格列表，按状态筛选。详情页可回放协商过程。
- 动态：Agent 关系图（MCP 和 A2A 调用动画、被拦截请求标记）、安全页（拦截记录和生效规则）、完整日志。
- 服务：Agent 权限滑块；"试一个请求"路由演示（Gateway → Identity → Policy → MCP / A2A / 拦截）；系统卡片（人看到的介绍与 Agent 读取的 JSON 对照）；技能流程图；工具列表。
- 自动演示模式，附字幕。可切换店主、客户和分屏三种视图。
- 拉绳切换深浅主题，带粒子扫过动画。
- 设置菜单：English、简体中文、Bahasa Melayu 三种语言。
- 动效面板（FX），可单独开关 27 种动效。
- 新品牌图标：两个 Agent 合成店铺拱门，顶上的圆点代表成交。
- `src/api-adapter.js`：唯一的后端接入层。包含任务状态映射、sen 转 RM，以及缺失接口的占位函数。默认使用演示数据，加 `?api=live` 读取同源后端。
- `INTEGRATION.md`：前后端接口对照表和待讨论差异。
- `build.py`：把源码合成单文件 `index.html`。

### 已知限制
- 读取真实数据的入口暂未启用，原因见 `INTEGRATION.md`：
  - 后端缺少逐轮报价和 FreshLink 审批接口；
  - 网关的安全策略会拦截内联脚本和样式。
- 页面依赖 Google Fonts，离线时会回退到系统字体。
