# 01.5.2 · 参数使用和重建说明

这是一套供研究人员离线复核的字典。业务运行端不得把它接成共享决策输入。它不新增后端模块、依赖、协议字段或授权。使用前先读[研究结论](parameter-research.md)、[重复计费表](double-counting.md)和[数据缺口](data-gaps.md)。

## 来源与公开范围

[来源档案](../../data/economics/sources.json)列出机构、原始链接、定位信息和必要的事实数值。43 条记录中包含内部缺口说明。仓库只新增研究人员的分析、核算所需的数值和引用，未附第三方报告全文、网页副本或图表。

- 美国能源信息署（EIA）的[再使用说明](https://www.eia.gov/about/copyrights_reuse.php)允许分发其自有数据，要求留意第三方材料。柴油序列保留来源及观测期，周一观测日不等于发布日期。
- 美国农业部（USDA）的[冷藏车运价数据页](https://agtransport.usda.gov/Truck/Refrigerated-Truck-Rates-and-Availability/acar-e3r8)未列明许可。本阶段引用已有市场表并计算统计值，未新增原始数据集副本。
- 行业协会、企业、学术论文及平台材料保留出处和用于复算的事实。未确认其完整报告、版面或图表可再分发。另行发布原件前须核对权利人条款。关于事实与原文表达的区别见[美国版权局说明](https://www.copyright.gov/help/faq/faq-general.html)。

## 文件分工

| 文件 | 用途 |
|---|---|
| [decision-factors.csv](decision-factors.csv) | 01.5.1 原始因素主表，定义 owner、category、优先级和查重风险 |
| [catalog.csv](../../data/economics/catalog.csv) | 手工维护的拆分定义，记录参数编号、名称、单位、分类、来源和查重编号。没有第二份人工参考值 |
| [sources.json](../../data/economics/sources.json) | 来源、位置、适用性、原始值或原始字段指针。43 条包括背景、校核及内部缺口定义，并非 43 份独立数据集 |
| [构建器](../../data/economics/build.py) 和[单元测试](../../data/economics/test_build.py) | Python 3.10+ 标准库，离线加载允许的研究资料，校验并重建派生物 |
| [parameters.csv](../../data/economics/parameters.csv) | 逐项完整字典。维护定义后重建，不在输出上改值 |
| [parameter-ranges.json](../../data/economics/parameter-ranges.json) | 按参数编号取值、精度、样本量、来源和时间状态 |
| [quality.json](../../data/economics/quality.json) | 阶段统计、逐因素缺失、输入哈希、市场筛选与缺少文档哈希的日期 |

`parameter_id` 采用 `因素编号.参数短名`，例如 `C15.marten`。前缀与因素表精确关联。`source_id` 是来源档案顶层键，后缀对应其 `raw_values` 成员。原始数值和派生数值保存为十进制字符串，避免二进制浮点转换。CSV 中 `null` 为字面缺失标记，JSON 为原生 null。读取 CSV 时不要把缺失字符串交给金额转换或替换为零。

原始值以 `@` 开头表示按 `file` 取值。JSON 使用点路径和从零开始的下标，CSV 使用列名。特殊名称 `abs7`、`sizewa`、`sizela`、`appearance`、`marten`、`depreciation` 的计算见下文。来源仅阐述规则或说明缺口时没有可用原始数值。`retrieved_on` 是本次查阅日，包括查阅本地摘录的日期。无法证实的发布、观测及生效日期保持 null，只有年或月的资料保留原精度。报告系列由逐行日期和原始链接定位，不把查询日当作发布时间。

## 数据适用边界

| 情况 | 允许用途 | 禁止推断 |
|---|---|---|
| A，直接场景观察 | 描述同产品市场或同方向运输行情 | 合同净额、可用车辆、真实底价 |
| B，公开转换参考 | 按地区、计费对象、车型、事件及单位转换后复核 | 跨企业直接套用或双边相加 |
| C，异期、异品种或设备 | 独立压力测试，显式标出偏差 | 本线真实均值和默认概率 |
| D，经营或授权 | 各端独立证据或另行批准的 `synthetic` 情境，衍生差额追溯基础项 | 公开行情推导企业权限，未知填零 |
| E，无适用依据 | 指出需补什么，关键判断受影响时暂停 | 凭经验补默认值 |

B 和 C 的区分以能否说明可核验的转换为准。例如区域柴油可用油卡、税费差核对，旧车型山路实耗、异地货损及旧工资没有可验证的线路转换，故仅作 C。D 和 E 的区别在于是否明确由本企业账簿、可执行报价或授权给出，缺少实证关系或适用外部费率的项目保留 E。

## 统计与清洗口径

1. 只从[市场五表](../../data/decision/README.md)取符合商品规格、报告日、路线和单位的历史观察。运价、运力和载货里程仅选 `lane=return`。不筛出仅五项完整的日期，因而各列分母不同，也不能把分位值拼作一笔订单。
2. 每份有效报告等权。产地、销地和运价优先取主流区间两端算术中点，主流缺失取全区间中点。全区间低高单列。172 期回程有 49 期主流、123 期全区间，保留 60 条 `midpoint_diff` 和 1 条 `source_year_diff` 的原始提示。没有按价格高低删样本、缩尾或填补。与[上游质量报告](../../data/decision/quality.json)一致地沿用已清洗表，异常单位、重复日、非正价、倒置区间及参考值不一致会中止重建。
3. 原始苹果报告链接按 `source` 列定位。2 条产地及 4 条销地记录缺源文档 SHA-256，日期见质量报告，保留并标记。输入文件哈希仅证明当前本地文件内容，不能替代原始发布方文件哈希。跨平台计算哈希前统一 CRLF 为 LF。
4. `S05.move` 仅配相差整七天的销地报告，按后一天标记，取两期中心差绝对值。114 期中 22 期没有精确前周，保留 92 对。相邻配对可能共用一天，重复报价不等于成交无风险。规格对照仅在[同日同市场的旧规格表](../../data/produce/gala.csv)内做 72 Fine 减 88 Fine、88 Fine 减 88 未注明。旧数据未并入周度取样。
5. 连续数据按升序、从零开始，对位置 `(n−1) × p` 两侧线性插值。保留最小、P10、P25、P50、P75、P90、最大值。`lower_reference / central_reference / upper_reference` 分别对应 P25、P50、P75。少于 10 个且存在多个不同值时程序拒绝自动拟合，需单独复核。只有单点或所有值相同，仅写中心。运力等级只保留有序中位等级与频数。`sample_size` 为本次纳入的报价数、配对数或独立公布指标数，单点 1 不表示原调查只有一名参与者。
6. Marten 按[整车分部](../../data/research/marten.csv)同一半年、同一分母，将营业费用扣燃油及税或折旧单项分别除以总里程，千美元除千英里。仅研究展示保留六位小数。ATRI 九项相加与非油口径复核。历史参考不改变 01 对输入小数及最终协议整数美分的约定。
7. 查重表七列含核对对象、可并用、互斥、已覆盖、事件和停止条件。`included_costs` 描述该主题下已有项目的覆盖关系，不能推断每一条单价均已含整组费用。`rule` 是主检查，不排斥其他适用检查。具体触发需企业核证。

## 避免未来信息泄漏

- **当时已知**　仍由[现有加载器](../../src/resource/open-resources/market.ts)按 `as_of` 和原有 7 天窗口读单期数据。严格历史验证还要有早于决策时点的实际发布或取得凭据、适用版本及生效时间。只有报告日期不能证明当时可用。来源发布时间缺失或只有年、月时，不自动放行。本阶段未修改运行时，未宣称现有历史表已经满足逐时可得性。
- **发布晚于观察**　[EIA 发布日历](https://www.eia.gov/petroleum/gasdiesel/schedule.php)说明周一价格通常在美东周二约 10 时发布，政府假期可顺延周三。[Marten 提交记录](https://www.sec.gov/Archives/edgar/data/799167/000143774926026046/0001437749-26-026046-index.htm)显示上半年报在 2026-08-06 提交。USDA 检验费于 2026-04-30 公告、10-01 生效，两者都要检查。`sources.json` 的 scope 条目也保留周报封面日期与路径日期不同的例子。
- **全样本描述**　生成物没有在线可用状态。若以后按某日做历史决策，必须先按当时已知、已生效且仍适用的原始记录截断，再计算滚动分位数。不能对全样本分位数打一个早期日期来回放。2026 年统一成本若用于更早情境，只能标为后发假设回放。
- **模拟与评估**　不读取企业两侧场景数值，不使用 `evaluation_only.csv`、未来价差、`weekly.csv`、`historical_example.json` 或固定演示集成结果。旧例中的规格差仅按其独立原报分析。事后计数仍由[上游离线审计](../../data/decision/audit.py)负责，按[实验原有划分](../../data/decision/experiment.md)单独评估。

## 仓库根目录复核

先运行测试和只读核查。确认手工来源或定义有意变化后，才运行重建命令。它只写上列三个派生文件，未通过输入校验时不会写入。测试在临时目录篡改副本，验证检查不会覆盖差异。

```sh
python data/economics/test_build.py
python data/economics/build.py --check
```

重建并复核使用以下命令。

```sh
python data/economics/build.py
python data/economics/build.py --check
```

与已有工作区一同验收时沿用以下检查。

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

本次环境为 Python 3.12.14、Node.js 24.16.0。校验程序仅使用 Python 3.10 具备的标准库功能。没有在 Python 3.10 解释器上另跑一遍。
