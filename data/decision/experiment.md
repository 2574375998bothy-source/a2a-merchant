# 01 实验说明 · Gala 当期快照与事后样本

由 [audit.py](audit.py) 单独生成。在线进程不加载本报告、事后表或质量统计。

## 时间划分与完整性

| 按 as_of 划分 | 当期行 | 五类完整 | 有缺项 | 完整且可配事后售价 |
|---|---:|---:|---:|---:|
| 开发 2023 | 19 | 18 | 1 | 18 |
| 验证 2024 | 52 | 51 | 1 | 51 |
| 留出 2025 起 | 65 | 41 | 24 | 39 |
| 合计 | 136 | 110 | 26 | 108 |

事后表有 110 个唯一采购日。按 purchase_date 与完整当期行求交集。完整但无对照 2 行，对照存在但当期不完整 2 行。价格来自采购后 2–5 天的洛杉矶报告。

按决策日顺序开发、调参、留出，不随机混排。跨边界才发布的对照不能用于前一阶段调参。公开报告日期不证明具体发布时间。7 天窗口包含第 7 天，过期保留日期和原因。

## 缺失原因

同一行可能缺多个字段，不能用下表求和来算缺失行数。

- `availability` · 超过 7 天 · 2 行
- `return_freight_usd` · 超过 7 天 · 2 行
- `sale_usd` · 无此前报告 · 1 行
- `sale_usd` · 超过 7 天 · 24 行

## 参数与来源

- 当期输入取自 04_agent/market_as_of.csv 并与 01_market 五表核对。价格单位为美元/车、美元/箱、美元/美制加仑。运力为 1–5 级。回程只用同报告日 return，优先主流中心，缺主流时用全区间中心，保留官方原值。
- 两个合成订单使用各自时点的市场参考。1 月采购单价及销售试算参考当日公开数据。2 月销售净额、箱数和去程收入为人为压力设定。里程、油耗和费用参照旧演示量级设定，均为模拟假设，未当作历史已知企业事实或授权。货主预留和预算、车队目标和折扣只来自各自合成文件，详见[场景接口](../../docs/scenarios.md)。
- 固定 2026-09-01 旧演示走原历史快照。新入口精确匹配 as_of，不把旧演示补入样本。

## 后续评估指标

分时间段报告完整率、可配率、经营或授权缺失率、超预算率、低于底价率、每单协商轮数、审批率与模拟预订率。在完整且可配的样本上另算售价绝对误差均值及按可售箱数加权的收入偏差。报告分母，区分证据缺失、明确拒绝和未成交。事后市场价不能当成实际订单回款。本报告仅做数据审计，尚无策略收益结论。

## 输入文件 SHA-256

相对 data/ 的路径，按文件原始字节计算。

- `decision/catalog.csv` `b5399ab28c63c77671a7d7f25540cd9ace8b2239da93c46e3c24eb010f3f3a24`
- `decision/quality.json` `b387dbec82bd0b42fa9c6db58d212436d50ccf13ff0e2cc866083b23c16c16b7`
- `decision/01_market/01_freight.csv` `f8c697b2b94a75a55298a258e549b133faea9033ed2de1635c76987567249db4`
- `decision/01_market/02_purchase.csv` `aff59ab258f1248dba2d159243c7f2332120f28816b127bb8ba8932cca9ec6c6`
- `decision/01_market/03_sale.csv` `8adb6f9560de5c2e54645f8d0a4756453e4146a38bb46ceb78694cad8f4fbefb`
- `decision/01_market/04_diesel_weekly.csv` `e0c1b302b8b3af7605ef59e77363ec84f029e029c4c7e4776a8e15dd4968cafb`
- `decision/01_market/05_capacity.csv` `96e24a9bb9a0c14c7ab313538988828270e5b7c6e1cce8886bf377a9f396d313`
- `decision/01_market/06_cost_references.json` `71dc21c44c0e2df0bdb5a9456bdb6703c5293ccab4c3fe430c7f1cf11f93dc96`
- `decision/01_market/sources.json` `7de7195813fb73cfe0e9966d0e195d5ff005c0a9dd90828c653d8b99a3f4a5f0`
- `decision/02_operations/inputs.template.json` `41283b840ef5d252d90d4baa961cb6c668c0b927d6687c009102eefed7ead2ca`
- `decision/03_authorization/rules.template.json` `f1fdbe89194fb2e93f1a62e385cadd9e4392fa177fd14b30956c16d28b003c9e`
- `decision/04_agent/market_as_of.csv` `76c061bda22319d451547c4d028a00ac2792eb2477737fa6c8ae71e02c29bb10`
- `decision/04_agent/evaluation_only.csv` `bac7b699dd849f3a15418e5cc72767b55c1b7bd3ef3c404fe919c18ec8de4c5c`
- `scenarios/gala-feb/order.json` `3e41311cfb557139ba8a828ae3f4ff065da27b780563769295cb1af645308717`
- `scenarios/gala-jan/order.json` `8f651e3062f4af3765f84c3a9788b5ee46702500ea4d43175aba35f42c272301`
- `scenarios/gala-feb/carrier/authorization.json` `5b66d8081277ef968771412a3d7db92ea0ce6619f3b1493c19e84f43610abd2d`
- `scenarios/gala-feb/carrier/operations.json` `7e488404925a5709f7260f4fc766125c5ebba3933d1dfdc5dd8cc0e6283cb2eb`
- `scenarios/gala-feb/shipper/authorization.json` `ef83b7a0adf89a67166848bd88dcbe01a752b5462c2873f7a0bc1b7a9519a930`
- `scenarios/gala-feb/shipper/operations.json` `c77f67315978cf976040bee87d019cee68acb613bff01927f5305ce499c9d9d7`
- `scenarios/gala-jan/carrier/authorization.json` `f3afc55675ac23b1975ff87671589f9d9d6fd53dc473e8e72c2ca788dc3779fe`
- `scenarios/gala-jan/carrier/operations.json` `f8f67860b0337e4a4fd5ccca1755c9f97187dc224257a259848ea8fc5c104872`
- `scenarios/gala-jan/shipper/authorization.json` `33d8f6e1c40052880aa9061b0e52a27175e1f1ad25058f1442b53a962ddf7683`
- `scenarios/gala-jan/shipper/operations.json` `a950eecabe25296045aff2bc8c965f1634684c20ddf07a573608962c31b8afde`
