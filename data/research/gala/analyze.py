"""Offline audit and historical comparison. Run from any directory with Python 3.10+."""
from pathlib import Path
from datetime import date
from statistics import median
from math import ceil
import csv
import io
import json
import re
import sys

ROOT = Path(__file__).resolve().parent
day = date.fromisoformat


def rows(filename):
    with (ROOT / filename).open(encoding='utf-8-sig', newline='') as f:
        return list(csv.DictReader(f))


def read(filename):
    return json.loads((ROOT / filename).read_text(encoding='utf-8-sig'))


def save(filename, content):
    path = ROOT / filename
    if '--check' in sys.argv:
        if path.read_text(encoding='utf-8') != content:
            raise SystemExit(f'Out of date: {path}')
    else:
        path.write_text(content, encoding='utf-8', newline='\n')


def price(r, prefix):
    lo, hi = (float(r[prefix + k]) for k in ['low', 'high'])
    m, n = (r[prefix + 'mostly_' + k] for k in ['low', 'high'])
    assert bool(m) == bool(n)
    a, b = (float(m), float(n)) if m else (lo, hi)
    assert 0 < lo <= a <= b <= hi
    return (a + b) / 2


obs = rows('observations.csv')
assert len(set(r['la_date'] for r in obs)) == len(obs) == 110
assert len(rows('supplement.csv')) == 33
cases = read('rounds.json')['cases']
for case in cases:
    assert [e['turn'] for e in case['events']] == list(range(1, len(case['events']) + 1))
    assert case['source'].startswith('https://')
cost = read('costs.json')
scenario = cost['assumptions']
qty = scenario['cartons']
storage = cost['storage']
pallets = ceil(qty / cost['carton_layout']['cartons_per_pallet'])
warehouse = max(storage['minimum_usd_per_truck'], pallets * (
    storage['usd_per_standard_pallet_in_and_out'] + scenario['storage_days'] * storage['usd_per_pallet_day']))
labor = [qty * scenario['fruit_per_carton'] * cost['wage']['mean_usd_hour'] / speed
         for speed in cost['sorting']['fruit_per_worker_hour']]
fraction = cost['loss']['market_transport_pct'] / 100
demo = []
for share in [0, fraction]:
    for wages in [0, min(labor), max(labor)]:
        revenue = qty * ((1 - share) * scenario['demo_la'] + share * scenario['residual_usd'])
        left = revenue - qty * scenario['demo_wa'] - warehouse - wages
        demo.append(dict(loss_pct=round(share * 100, 3), inspection=round(wages, 2),
                         before_profit_and_other_fees=round(left, 2),
                         after_freight=round(left - scenario['demo_freight_usd'], 2)))

freight = {day(r['report_date']): r for r in rows('../../market/west_coast.csv') if r['return_center_usd']}
for row in rows('freight_2023.csv'):
    assert row['origin'] == 'YAKIMA VALLEY AND WENATCHEE DISTRICT, WASHINGTON'
    assert row['destination'] == 'LOS ANGELES' and row['distance'] == '1250'
    key = day(row['date'][:10])
    assert key not in freight
    freight[key] = {'return_center_usd': (float(row['weeklow']) + float(row['weekhigh'])) / 2}
records = []
for r in obs:
    a, b = day(r['wa_date']), day(r['la_date'])
    if records:
        assert 6 <= (a - day(records[-1]['wa_date'])).days <= 8
    assert 2 <= (b - a).days <= 5
    for k, name in [('wa', 'YA_FV110'), ('la', 'HC_FV010')]:
        assert name in r[k + '_source'].upper() and re.fullmatch('[a-f0-9]{64}', r[k + '_sha256'])
    if r['national_crosscheck']:
        assert a.strftime('%Y%m%d') in r['national_crosscheck'] and len(r['national_sha256']) == 64
    wa, la = price(r, 'wa_'), price(r, 'la_')
    gap = la - wa
    f = max((t for t in freight if 0 < (a - t).days <= 7), default=None)
    rate = float(freight[f]['return_center_usd']) if f else None
    edge = qty * (float(r['la_low']) - float(r['wa_high']))
    stress = qty * ((1 - fraction) * float(r['la_low']) - float(r['wa_high']))
    records.append(dict(wa_crop=r['wa_crop'], wa_date=str(a), la_date=str(b), lag_days=(b - a).days,
                        wa_mid=round(wa, 3), la_mid=round(la, 3), spread=round(gap, 3),
                        freight_date=str(f) if f else '', freight_range_mid=rate,
                        left_after_freight=round(qty * gap - rate, 2) if f else None,
                        edge_after_freight=round(edge - rate, 2) if f else None,
                        stress_after_freight=round(stress - rate, 2) if f else None))
file = io.StringIO()
writer = csv.DictWriter(file, fieldnames=records[0].keys(), lineterminator='\n')
writer.writeheader()
writer.writerows(records)
save('weekly.csv', file.getvalue())
result = dict(warehouse=warehouse, inspection=[round(v, 2) for v in labor], demo=demo,
              same_day_crosschecks=sum(bool(r['national_crosscheck']) for r in obs),
              events=sum(len(c['events']) for c in cases), seasons={})
for year, size in [('2023', 55), ('2024', 51), ('2025', 4)]:
    season = [r for r in records if r['wa_crop'] == year]
    assert len(season) == size
    paired = [r for r in season if r['freight_date']]
    result['seasons'][year] = dict(
        weeks=size, wa_from=season[0]['wa_date'], wa_to=season[-1]['wa_date'],
        medians={k: round(median(r[k] for r in season), 4) for k in ['wa_mid','la_mid','spread']},
        adjacent_equal_la=sum(x['la_mid'] == y['la_mid'] for x, y in zip(season, season[1:])),
        weeks_with_freight=len(paired),
        cover_mid=sum(r['left_after_freight'] >= 0 for r in paired),
        cover_edge=sum(r['edge_after_freight'] >= 0 for r in paired),
        cover_stress=sum(r['stress_after_freight'] >= 0 for r in paired),
        median_left_after_freight=median(r['left_after_freight'] for r in paired))
data = json.dumps(result, ensure_ascii=False, indent=2) + '\n'
save('summary.json', data)
print(data)
