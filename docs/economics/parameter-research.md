# 01.5.2 · 经营参数调研与数据依据核实

2026-12-15 · 研究对象为华盛顿州雅基马至洛杉矶的 Gala 88s Fine 冷藏整车。基线为本地 `codex/backhaul-simulation-01` 的 `900bc42a8286b07a940e4451105ab9b8c3bf90f3` 加 01 和 01.5.1 未提交成果。沿用[场景契约](../scenarios.md)。本次没有加入经营决策、报价策略、真实付款或派车。

**可直接观察的是商品与线路市场。最影响本单可行性的约束大多掌握在企业手里。** 已有行情可以做描述统计，却不能直接回答本批最高愿付、车队最低愿收或是否成交。

[参数字典](../../data/economics/parameters.csv) · [来源档案](../../data/economics/sources.json) · [取值范围](../../data/economics/parameter-ranges.json) · [质量报告](../../data/economics/quality.json) · [查重](double-counting.md) · [缺口](data-gaps.md) · [使用与重建](parameter-usage.md)

## 审核 01.5.1

保留[原始 44 项因素](decision-factors.csv)和原编号。以下是本阶段对[货主](shipper-interests.md)、[车队](carrier-interests.md)、[协商矩阵](negotiation-matrix.md)和[备选路径](batna.md)的复核与修正。后续参数使用以本页及字典为准。

| 审核问题 | 发现 | 处理及原因 |
|---|---|---|
| 是否遗漏重要因素 | 佣金、可退款、实际可取消临工、分段冷机和预约证据容易藏在总额里 | 分别纳入 S03、S01、S09、C04、S10。五个本单费率配置保留在 C08、C09，避免平台价表替企业做主 |
| 是否有重复因素 | S03 与 S04 的比例互补，S19 与 C14 看同一运力，C12 与 C13 会共享后单 | 锁售比例只独立确定一个，运力只维护 S19.level，后单按实际路径计一次 |
| 是否混淆概念 | 采购净额是整批成本，可退额影响退出。区域低价是行情，最低利润和最大折扣是权限 | 按计量对象分项。单列 S13 目标与下限，C19 两项门槛与 C20 基准。行业利润不能推导企业批准值 |
| 哪些无法独立观测 | 净增程、延迟销售损失、可避免劳动、替代贡献都需要两条路径 | 保持反事实差额与原始输入的区别，未核实基准前不把差额当额外凭证 |
| 是否可能重复计费 | 货损折价、成本分摊、双边平台收费和机会收益最易相加 | 设 15 组[互斥及触发检查](double-counting.md)，覆盖要求的 12 项和时序、信用、取消 |
| 优先级是否合理 | 30 项 P0 因素中存在低适用性的旧参考。部分 P1、P2 因素中又有必须遵守的约束 | 保留原研究优先级便于回溯，另按证据等级限制使用。C07 的行业分项只为核重，S18 的客户硬截止不因分期而延后 |
| 利益冲突是否有依据 | 平台两侧付收条款不同，司机等待未必获赔，仓库另收特殊服务费 | 支持研究占用、人工与条款交换。没有证据证明三档月台必然节省特定金额，不认定任何固定让价有效 |

原阶段的 C 表示企业数据，本阶段的 C 表示跨场景压力参考。两套编码不能直接连接。本次每个参数只归一类，以 `parameter_id` 的前缀关联 `factor_id`。字典的 `category` 继承原因素的主要经营作用，具体金额的收付方向、覆盖项和政策性质看参数说明及查重表。

## 覆盖情况

| 优先级 | A 直接公开 | B 行业换算 | C 仅压力 | D 企业设定或推导 | E 无充分证据 | 合计 |
|---|---:|---:|---:|---:|---:|---:|
| P0 | 5 | 22 | 8 | 81 | 9 | 125 |
| P1 | 1 | 21 | 4 | 13 | 4 | 43 |
| P2 | 0 | 3 | 0 | 2 | 1 | 6 |
| 合计 | 6 | 46 | 12 | 96 | 14 | 174 |

货主和车队各 87 项。P0 的五项 A 为 `S01.wa`、`S04.la`、`C14.low`、`C14.linehaul`、`C14.high`。后三项来自同一批回程运价记录。A 中的中心是对同场景公开报价带做的算术整理。参数数不能当作相互独立的来源数。D、E 的所有参考值及样本量均为 `null`，没有将合成订单数值并入统计。

## 同口径历史观察

以下为整个研究样本的离线描述。日期和筛选见[构建规则](parameter-usage.md)，原始报价逐行来源见[产地](../../data/decision/01_market/02_purchase.csv)与[销地](../../data/decision/01_market/03_sale.csv)。下表适度省略末尾零。

| 参数及单位 | 时间范围 | 样本 | 最小 | P10 | P25 | P50 | P75 | P90 | 最大 |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 产地，美元/箱 | 2023-08-23 至 2026-09-02 | 136 | 25.95 | 27.5625 | 28.45 | 30.45 | 33.45 | 35.45 | 37.95 |
| 销地，美元/箱 | 2023-08-28 至 2026-08-26 | 114 | 32.50 | 34 | 40.50 | 41.50 | 41.50 | 42.50 | 45.50 |
| 整七日销地绝对变动，美元/箱 | 2023-09-08 至 2025-09-26，按配对终日 | 92 | 0 | 0 | 0 | 0 | 0 | 1.45 | 7 |
| 回程参考，美元/车 | 2023-08-15 至 2026-12-08 | 172 | 2,040 | 2,200 | 2,550 | 2,725 | 2,950 | 3,350 | 4,700 |
| 回程低端，美元/车 | 同上 | 172 | 1,600 | 1,900 | 2,200 | 2,400 | 2,700 | 3,000 | 4,000 |
| 回程高端，美元/车 | 同上 | 172 | 2,130 | 2,800 | 2,800 | 3,000 | 3,300 | 3,700 | 5,200 |
| 西海岸柴油，美元/美制加仑 | 2023-08-14 至 2026-12-07 | 174 | 4.079 | 4.2072 | 4.30125 | 4.5235 | 5.528 | 6.5524 | 7.456 |

[USDA 运价及运力](https://agtransport.usda.gov/Truck/Refrigerated-Truck-Rates-and-Availability/acar-e3r8)的回程运力 1 至 5 级分别有 31、23、86、26、6 期。等级中位数为 3。172 期的市场里程均为 1,250 英里，只保留单点。观测周数多不代表有 172 个实测路线。油价取 [EIA PADD 5](https://www.eia.gov/dnav/pet/hist/LeafHandler.ashx?f=W&n=PET&s=EMD_EPD2D_PTE_R50_DPG) 对应的本地周表。原网址访问异常后，通过同序列公开检索结果抽核 2024-01-22、01-29 两周。未重新下载全表。

## 对货主有用的证据

1. **采购与销售。** 实际发票应区分固定价、按市场日定价及可退货情况，逐份记录定价日、折让、已含服务与数量。没有取得本企业合同，不虚构三套价格。[USDA 产地报告](https://mymarketnews.ams.usda.gov/filerepo/sites/default/files/2412/2026-08-12/1344278/ams_2412_01616.pdf)的 72 Fine 与 88 Fine 主流中心差 3.50 美元/箱，88 Fine 与未注明外观差 3.00 美元/箱。[洛杉矶报告](https://mymarketnews.ams.usda.gov/filerepo/sites/default/files/2306/2026-08-26/1347353/ams_2306_01621.pdf)同日 72 与 88 Fine 中心差 5 美元/箱。以上只在各自报告内比较。没有销售凭证，不能把外观标签价差当作实际降级损失。[USDA 寄售说明](https://www.ams.usda.gov/rules-regulations/paca/common-terms)支持分开核佣金、费用及货款归属，没有给本单统一佣金。
2. **损耗与保鲜。** [UC Davis 的 Gala 采后资料](https://postharvest.ucdavis.edu/produce-facts-sheets/apple-gala)提示采后硬度及冷却的重要性。[振动研究](https://doi.org/10.1002/pts.2840)研究 Fuji 与 Jonagold 的模拟运输，显示包装与悬挂条件会改变碰伤。来源 india 的 0.91% 为印度市场运输环节，bruise 的 18.1% 为旧试验深纸浆托碰伤果数比例。二者不得直接折算本线报废箱数或残值。原表定位和不同分母见来源档案。
3. **仓储与搬运。** [RISUS Vernon 冷库](https://risusllc.com/services/cold-storage)在 2026 年 11 月列标准托进出 15 美元、托日 2.50 美元、每车最低 75 美元、缠膜 7.50 美元/托、非营业时预约进场 250 美元。不能把最后一项当作准时装卸保证的价格。[BLS 洛杉矶 2023 年工资表](https://www.bls.gov/oes/2023/May/oes_31080.htm)中分拣与搬运岗位均值分别为 19.03 和 19.80 美元/小时，只保留旧年份压力对照。未取得同站新增人时、雇主负担或可退人工金额。
4. **检验与包装。** [USDA 鲜果蔬费表](https://www.ams.usda.gov/services/grading/fees)与[联邦公告](https://www.govinfo.gov/content/pkg/FR-2026-04-30/html/2026-08399.htm)一致。2026-10-01 起，整批质量及状态检验 267 美元，整批仅状态检查 220 美元。属于不同服务选项，不代替仓内复检工资。[WSU 2024 Gala 预算表 2.1](https://wpcdn.web.wsu.edu/cahnrs/uploads/sites/5/TB107E_2024-Gala-Enterprise-Budget.pdf)的成熟期包装费按英亩计，含收货和装箱。既不能按批次直接套用，也不能用果园出箱率推断运输损耗。
5. **延迟、取消与替代。** 客户改约、当地收购、备车及冷库需要当时有效的报价与容量。整七日价格变化多次为零只说明重复报价，不证明推迟销售无损。[备选表](batna.md)继续适用。S12、S22 分别核实际回款和批准账期，不能从平台付款期限推断销售回款。

## 对车队有用的证据

1. **每英里覆盖。** [ATRI 2026 年发布稿](https://truckingresearch.org/2026/07/new-atri-report-details-accelerating-costs-and-low-profitability-despite-cuts/)给出 2025 年总率 2.336、非油率 1.854 美元/英里。[FleetOwner 列出的九项](https://www.fleetowner.com/emissions-efficiency/article/55417694/trucking-by-the-numbers-2026-the-price-of-operating-a-fleet)合计 2.336，减 0.482 燃油后等于 1.854。构建时检查此等式。二手分项稿于 2026-11-10 发布，不能当作 9 月初已获得的分项证据。
2. **交叉口径。** [Marten 半年报](https://www.sec.gov/Archives/edgar/data/799167/000143774926026046/mrtn20260630_10q.htm)的整车分部非油率为 (220237 − 53864) ÷ 73762，约 2.255538 美元/英里，其中折旧约 0.439115。与行业非油率的差异不能解释为纯冷链溢价。[年报](https://www.sec.gov/Archives/edgar/data/799167/000143774926005971/mrtn20251231_10k.htm)还显示用品维护含部分装卸与通行。这两套成本只可互为对照。
3. **油耗与距离。** [ORNL 表 10](https://tedb.ornl.gov/downloads/archive/2012_Vehicle_Technologies_Market_Report.pdf#page=93)的轻重组为 9.5、7.9 英里/美制加仑，车辆总重、坡度与速度受限。[CARB 注 129](https://ww2.arb.ca.gov/sites/default/files/2022-10/CARB%202022%20TRU%20Technology%20Assessment%2010-14-22.pdf#page=61)给出柴油冷机典型 0.8 美制加仑/运行小时。按来源 pickup、route、empty 拼接城市里程得到 143 + 1,250 − 1,135 = 258 英里。这只是混合参考下的几何差，不能据此填实际增程、行车时长或司机余量。
4. **等待与服务。** [ATRI 滞留调查](https://truckingresearch.org/2024/09/new-research-documents-substantial-financial-and-safety-impacts-from-truck-driver-detention/)中冷藏司机自报超两小时的频率为 56.2%，不代表该月台分布。[平台货主条款](https://help.uber.com/en/freight/shipper/article/what-is-uber-freight%E2%80%99s-accessorial-policy?nodeId=87452ee8-b391-417f-ae21-2585595475fc)列美元口径超免时后 50 美元/小时、按 15 分钟进位、封顶 250 美元。[车队条款](https://help.uber.com/freight/carrier/article/what-is-uber-freight%E2%80%99s-accessorial-policy?nodeId=993f6166-3606-40af-bdbd-ab27905c0567)为符合条件的 40 美元/小时，至多 5 小时。货主搬托费 75 美元/设施，不据此填车队协助实收或实际人工。三类参数单独保留。
5. **调度及风险。** [FMCSA 工时摘要](https://www.fmcsa.dot.gov/regulations/hours-service/summary-hours-service-regulations)与[农产品例外指引](https://www.fmcsa.dot.gov/hours-service/elds/regulatory-guidance-transportation-agricultural-commodities-including-livestock)用于确定应核实哪些记录。不能由商品名称推断适用例外或剩余工时。下一单可行性、已承诺时间、其他载货净值及等不到货的退路只能在车队侧核实。

## 影响判断的限度

本阶段未做控制其他条件的敏感性试算，因而不排列影响强弱。预计货主对可收净货款、采购净额、损失去向、可避免支出和全包授权敏感。预计车队对增程、油耗、非油成本边界、去程净收、可替代运单及利润门槛敏感。时间、容量和授权等硬条件可以直接排除方案。历史分位数、旧演示和一二月合成订单均不足以证明哪个变量最重要。
