# 01 · 按决策日加载 Gala 回程订单

[旧回程演示](backhaul.md) · [公共契约](../src/contracts.ts) · [数据目录](../data/decision/README.md) · [离线实验记录](../data/decision/experiment.md) · [ADR 021](decisions/v0.2.md#adr-021)

本模式只做本机合成企业试算和询价。保留商品工作台、旧回程、控制台及演示访客原有入口。新场景各用独立内存库，不派车、不支付。场景编号与日期共同区分班次。所有命令在仓库根目录使用 Node.js 24.12+ 的 24.x 运行。

## 启动和核对

1. 旧版固定在 2026-09-01。`npm run backhaul:demo` 会演示到本地预订，`npm run backhaul:console` 启动旧版内存控制台。`npm start` 仍是商品工作台。
2. 只看历史市场时使用 `npm run backhaul:market -- 2024-01-25`，也可换成 `2025-12-18` 看主流区间和过期售价。`2026-09-01` 在当期表内没有对应行，新入口会给出五项缺失，旧版不受影响。
3. 单独运行 `npm run backhaul:shipper -- gala-jan` 可在货主侧检查限额，不联网。需要询价时，在车队终端运行 `npm run backhaul:scenario -- gala-jan`。默认是 127.0.0.1 的 4312 端口，可设 `BACKHAUL_PORT`。使用临时凭据或在进程环境配置两个不同的演示令牌。
4. 另开货主终端，只给它本次模拟服务的 `A2A_BUYER_TOKEN`。执行 `npm run backhaul:shipper -- gala-jan http://127.0.0.1:4312`。它向本机发送一笔灵活到仓、自行卸货的询价，轮询到报价发布后核对班次与货物。输出中的 `limitCents` 只在货主本机计算。不要把该终端输出作为车队请求。命令不会代替任何一方批准、改约或确认。
5. 切换另一单时，将两端的 `gala-jan` 一并替换为 `gala-feb`。可停止前一个内存服务后重新启动，也可以用不同端口同时运行。关闭服务只丢弃其内存数据，不删除已有数据库。若通过控制台手测，请使用手动条件，内置四轮播放仍是原演示脚本。

| 场景 | 洛杉矶当地决策日 | 班次 | 箱数 | 货主限额（美分） | 初始总价上限（美分） |
|---|---|---|---:|---:|---:|
| [gala-jan](../data/scenarios/gala-jan/order.json) | 2024-01-25 | SEA-YKM-LAX-20240125-gala-jan | 1,000 | 382500 | 360000 |
| [gala-feb](../data/scenarios/gala-feb/order.json) | 2024-02-01 | SEA-YKM-LAX-20240201-gala-feb | 900 | 290000 | 360000 |

上表只供开发者对照。2 月刻意模拟可承受额低于初始报价的情况，询价仍允许，后续如何还价或退出留给后续编号。车队发布报价时不知道货主限额。

## 共享输入与市场口径

[Open Resources](../src/resource/open-resources/index.ts) 提供 `marketSnapshot(asOf, root?)` 与 `loadOrderScenario(id, root?)`。默认 `root` 指向仓库 `data/` 的目录 URL。隔离测试可以传仅含公开资源与本方文件、末尾带斜杠的目录 URL。运行进程不需要另一方目录。`asOf` 是严格的日历日字符串。`decisionAt` 和各时间戳须带 Z 或明确偏移，决策时刻的美国洛杉矶当地日期必须等于 `asOf`。

- `MarketSnapshot` 按 `04_agent/market_as_of.csv` 精确取唯一行。采购日为前一天，其余来源必须早于决策日且在 7 天内。使用 `catalog.csv` 核对单位，与采购、销售、柴油、运价、运力五表分别核对来源。苹果限制为 WA Gala 88s Fine，柴油为 PADD5 每美制加仑周价。运价与运力只按 `return_freight_date` 和 `lane=return` 关联，不能混用去程。
- `purchase.usdPerCarton`、`sale.usdPerCarton`、`diesel.usdPerUsGallon` 以及 `freight` 价格保留十进制字符串，`capacity.level` 为 1–5。`freight.lowUsd/highUsd` 给出全区间，`rangeMidUsd` 是全区间中心。`basis=mostly` 时 `referenceUsd` 取主流中心，保留 `mostlyLowUsd/mostlyHighUsd`。`reportedMidpointUsd` 另列原表值。2025-12-18 的参考为 2,750 美元，全区间中心为 2,850 美元。
- 缺项时相应字段省略，`missing[]` 给出 `field`、`reason`，有记录时附 `reportDate` 和 `ageDays`。`no_snapshot` 表示没有该日行，`not_reported` 表示未报告，`outside_window` 表示过期，`missing_source` 表示找不到匹配源行。不使用前后邻近日期补值。重复键、错误单位、未来日期、非法值、来源矛盾或结构损坏会报错。新车队服务要求五类参考完整，不完整时拒绝启动并列出缺项。货主侧仍可检查自己的合成收支。
- `OrderScenario` 只保留场景元数据、决策时点、班次、路线、货品、箱数、提送时点、温度和公开市场。班次由日期及编号生成。每份合成文件须含 `synthetic: true`、`owner`、`kind`、`scenarioId`、`source`、`version`、`validFrom`、`validUntil`。按历史 `decisionAt` 检查左闭右开有效期，经营观察不能晚于决策时点。报价有效期另按服务时钟和会话截止时间核算。

## 02 与 03 可分别使用的接口

| 使用方 | 入口、返回值 | 数据归属与现阶段用途 |
|---|---|---|
| 外部货主 | [clients/shipper/index.ts](../clients/shipper/index.ts) 的 `loadShipperScenario(id, root?)` → `{ order, operations, authorization, limitCents }`，`shipperLimitCents(operations, authorization)` | `shipper/operations.json` 含库存、锁定量、批次采购净额、已含服务、已确认与未售净回款、额外处理费。`shipper/authorization.json` 含利润、总预算、付款审批和风险。仅在货主本地核额 |
| 车队 | [Protected Business Resources](../src/resource/protected-business-resources/index.ts) 的 `loadCarrierScenario(id, root?)` → `{ order, operations, authorization }` | `carrier/operations.json` 含位置、空重里程、司机时间、车次、去程净收、油耗与调度核验。`carrier/authorization.json` 含收益目标、月台让价、报价期限、附加费及风险 |
| 商家组装 | [src/main.ts](../src/main.ts) 的 `createScenarioBackhaul(db, id, root?, clock?)` | 传入 `openDatabase(':memory:', 'backhaul')`。只加载车队和公共文件，复用异步任务、候选、审批、预订与重放。单实例一个固定班次。调用结束时停止管理器，再关闭数据库 |
| 货主询价 | `requestQuote(order, origin, buyerToken)` → `Promise<BackhaulTask>` | 仅使用货主身份，发 `POST /a2a/message:send`，按 `GET /a2a/tasks/{id}` 轮询。只发送动作及本轮条款，不上传场景文件、预算或采购成本 |

货主续办沿用 `BackhaulTerms` 和完整条款，车队从 `GET /api/tasks` 审批列表进入 `POST /api/tasks/{id}/review`。角色视图沿用 `BackhaulTask`。双方可见本版报价、条款、建议、历史与动作。车队成本、底价、审批备注和内部决策仅车队可见，候选标识仅供服务内部使用。公开报价批准、货主采购预算与付款审批分别处理。01 没有引入自动付款或新审批权限。司机工时与风险参数保留给后续规则，当前仅检查已有核验标志、驾驶时间为正和车辆可用时间，不做完整排班或风险决策。

## 精度与保密

十进制文件字段用非负字符串，最多 18 位小数。计算用整数分子和分母，油价、油耗和里程不逐段取整。货主限额为预计净回款减整批采购、额外处理费和最低利润后，与批准总预算取较低者，最终向下到美分。1 月每箱 27.675 美元乘 1,000 箱得到 27,675 美元。车队用市场低端、相对空返增量成本加机会成本及增量收益目标、整趟成本加目标减去程净收入三者的最高值，最终向上到美分。2 月底价约 3,279.20084 美元，得到 327921 美分。协议及报价费率必须为安全整数美分，拒绝溢出。未提供数值不能替换为零。合成文件显式写出的零是场景假设。

敏感实值仅限各企业本机私有目录，例如被忽略的 `.local/private/`。不要把真实数据写入示例或空模板。双端部署各自只分发 `order.json`、当期公开表和自身子目录。仓库内的两侧样例均为公开的虚构数据，路径隔离不代替操作系统权限。事后售价文件不随在线输入分发。

## 验证与离线审计

[货主测试](../clients/shipper/index.test.ts) 已纳入 `tsconfig.json`、`npm test`、`npm run backhaul:test` 与 `npm run check`。商家模块测试随各模块维护。[跨模块测试](../test/backhaul-scenario.test.ts) 覆盖单侧文件启动、HTTP 询价、精度、事后表改价及缺失后的结果一致性。[边界检查](../test/architecture.ts) 限制外部客户端导入，并禁止运行代码使用事后表。

```sh
node --test "src/resource/open-resources/*.test.ts" "src/resource/protected-business-resources/*.test.ts" "src/execution/capability-engine/*.test.ts" "src/coordination/task-manager/*.test.ts" "clients/shipper/*.test.ts"
node --test "test/backhaul*.test.ts" test/candidate-lifecycle.test.ts
npm run backhaul:test
npm run check
python data/build.py --check
python data/research/calculate.py --check
python data/research/gala/analyze.py --check
python data/decision/build.py --check
python data/decision/audit.py --check
```

仅离线工具按采购日报告匹配数。`python data/decision/audit.py` 重新生成[实验说明](../data/decision/experiment.md)。数据更新时先核查和解释样本、时间切分、缺失原因或哈希差异，再更新记录，禁止为达目标数量补值。
