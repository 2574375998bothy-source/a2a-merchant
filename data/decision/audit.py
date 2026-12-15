"""Offline only. Build or verify the experiment inventory from actual source rows."""
import argparse
import csv
import hashlib
import json
from collections import Counter
from datetime import date
from decimal import Decimal
from difflib import unified_diff
from pathlib import Path

ROOT = Path(__file__).resolve().parent
REPORT = ROOT / 'experiment.md'


def rows(path):
    with (ROOT / path).open(encoding='utf-8-sig', newline='') as stream:
        return list(csv.DictReader(stream))


def unique(records, key):
    result = {row[key]: row for row in records}
    if len(result) != len(records) or '' in result:
        raise ValueError(f'空键或重复键 {key}')
    return result


def audit():
    points = rows('04_agent/market_as_of.csv')
    unique(points, 'as_of')
    by_purchase = unique(points, 'purchase_date')
    labels = unique(rows('04_agent/evaluation_only.csv'), 'purchase_date')
    sales = unique(rows('01_market/03_sale.csv'), 'report_date')
    quality = json.loads((ROOT / 'quality.json').read_text(encoding='utf-8'))
    for purchase, label in labels.items():
        later = label['later_market_date']
        lag = (date.fromisoformat(later) - date.fromisoformat(purchase)).days
        price = Decimal(label['later_sale_usd_per_carton'])
        if (purchase not in by_purchase or not 2 <= lag <= 5 or lag != int(label['lag_days'])
                or later <= by_purchase[purchase]['as_of'] or price != Decimal(sales[later]['reference_usd'])):
            raise ValueError(f'事后对照日期或价格不符 {purchase}')

    gaps = Counter()
    splits = {'开发 2023': Counter(), '验证 2024': Counter(), '留出 2025 起': Counter()}
    totals = Counter()
    for point in points:
        cutoff = date.fromisoformat(point['as_of'])
        if (cutoff - date.fromisoformat(point['purchase_date'])).days != 1:
            raise ValueError('采购日与决策日不符')
        missing = []
        for name, key in [('sale', 'sale_usd'), ('return_freight', 'return_freight_usd'),
                          ('diesel', 'diesel_usd'), ('return_freight', 'availability')]:
            source = point[name + '_date']
            age = (cutoff - date.fromisoformat(source)).days if source else None
            if age is not None and (age <= 0 or str(age) != point[name + '_age_days']):
                raise ValueError(f'来源日期异常 {cutoff} {name}')
            if point[key] and (age is None or age > 7):
                raise ValueError(f'超窗数据仍有金额或等级 {cutoff} {name}')
            if not point[key]:
                missing.append(key)
                reason = '无此前报告' if age is None else '超过 7 天' if age > 7 else '源值空缺'
                gaps[key, reason] += 1
        if not point['purchase_usd_per_carton']:
            missing.append('purchase_usd_per_carton')
            gaps['purchase_usd_per_carton', '源值空缺'] += 1
        complete = not missing
        matched = complete and point['purchase_date'] in labels
        split = '开发 2023' if cutoff.year < 2024 else '验证 2024' if cutoff.year == 2024 else '留出 2025 起'
        counts = Counter(total=1, complete=int(complete), missing=int(not complete), matched=int(matched))
        totals.update(counts)
        splits[split].update(counts)
    if (len(points) != quality['as_of_rows'] or totals['complete'] != quality['complete_market_rows']
            or len(labels) != quality['comparison_only_rows'] or quality['lookback_days'] != 7
            or any(sum(n for (key, _), n in gaps.items() if key == field) != quantity
                   for field, quantity in quality['as_of_missing'].items())):
        raise ValueError('quality.json 与数据不一致，请核对原表和生成记录')

    lines = ['# 01 实验说明 · Gala 当期快照与事后样本', '',
             '由 [audit.py](audit.py) 单独生成。在线进程不加载本报告、事后表或质量统计。', '',
             '## 时间划分与完整性', '',
             '| 按 as_of 划分 | 当期行 | 五类完整 | 有缺项 | 完整且可配事后售价 |',
             '|---|---:|---:|---:|---:|']
    for split, c in [*splits.items(), ('合计', totals)]:
        lines.append(f"| {split} | {c['total']} | {c['complete']} | {c['missing']} | {c['matched']} |")
    lines += ['', f"事后表有 {len(labels)} 个唯一采购日。按 purchase_date 与完整当期行求交集。"
              f"完整但无对照 {totals['complete'] - totals['matched']} 行，对照存在但当期不完整 "
              f"{len(labels) - totals['matched']} 行。价格来自采购后 2–5 天的洛杉矶报告。", '',
              '按决策日顺序开发、调参、留出，不随机混排。跨边界才发布的对照不能用于前一阶段调参。'
              '公开报告日期不证明具体发布时间。7 天窗口包含第 7 天，过期保留日期和原因。', '',
              '## 缺失原因', '', '同一行可能缺多个字段，不能用下表求和来算缺失行数。', '']
    for (field, reason), count in sorted(gaps.items()):
        lines.append(f'- `{field}` · {reason} · {count} 行')
    lines += ['', '## 参数与来源', '',
              '- 当期输入取自 04_agent/market_as_of.csv 并与 01_market 五表核对。价格单位为美元/车、美元/箱、美元/美制加仑。'
              '运力为 1–5 级。回程只用同报告日 return，优先主流中心，缺主流时用全区间中心，保留官方原值。',
              '- 两个合成订单使用各自时点的市场参考。1 月采购单价及销售试算参考当日公开数据。2 月销售净额、箱数和去程收入为人为压力设定。'
              '里程、油耗和费用参照旧演示量级设定，均为模拟假设，未当作历史已知企业事实或授权。'
              '货主预留和预算、车队目标和折扣只来自各自合成文件，详见[场景接口](../../docs/scenarios.md)。',
              '- 固定 2026-09-01 旧演示走原历史快照。新入口精确匹配 as_of，不把旧演示补入样本。',
              '', '## 后续评估指标', '',
              '分时间段报告完整率、可配率、经营或授权缺失率、超预算率、低于底价率、每单协商轮数、审批率与模拟预订率。'
              '在完整且可配的样本上另算售价绝对误差均值及按可售箱数加权的收入偏差。报告分母，区分证据缺失、明确拒绝和未成交。'
              '事后市场价不能当成实际订单回款。本报告仅做数据审计，尚无策略收益结论。',
              '', '## 输入文件 SHA-256', '', '相对 data/ 的路径，按文件原始字节计算。', '']
    inputs = [ROOT / 'catalog.csv', ROOT / 'quality.json', *sorted((ROOT / '01_market').glob('*')),
              ROOT / '02_operations/inputs.template.json', ROOT / '03_authorization/rules.template.json',
              ROOT / '04_agent/market_as_of.csv', ROOT / '04_agent/evaluation_only.csv',
              *sorted((ROOT.parent / 'scenarios').glob('*/order.json')),
              *sorted((ROOT.parent / 'scenarios').glob('*/*/*.json'))]
    for path in inputs:
        lines.append(f'- `{path.relative_to(ROOT.parent).as_posix()}` `{hashlib.sha256(path.read_bytes()).hexdigest()}`')
    return '\n'.join(lines) + '\n'


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    report = audit()
    if args.check:
        previous = REPORT.read_text(encoding='utf-8') if REPORT.exists() else ''
        if previous != report:
            print(''.join(unified_diff(previous.splitlines(True), report.splitlines(True), '保存记录', '本次计算')))
            raise SystemExit('审计差异，请先解释来源、时间窗口及样本变化')
    else:
        REPORT.write_bytes(report.encode('utf-8'))
    print(report.split('## 缺失原因')[0])
