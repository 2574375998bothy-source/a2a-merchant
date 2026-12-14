"""Build the offline research inputs. Never read or write private operational records."""
import argparse
import csv
from datetime import date, timedelta
from decimal import Decimal as D
import io
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA = ROOT.parent
MARKET = '01_market/'
AGENT = '04_agent/'
GALA = 'research/gala/'
LANES = {
    ('YAKIMA VALLEY AND WENATCHEE DISTRICT, WASHINGTON', 'LOS ANGELES'): 'return',
    ('SANTA MARIA CALIFORNIA', 'SEATTLE'): 'outbound',
}
LEVELS = {1: '过剩', 2: '略多', 3: '充足', 4: '略紧', 5: '紧缺'}
SKU = ('WA', 'Gala', 'WA Extra Fancy', 'cartons tray pack', '88', 'fine')
PIVOT = '2026-09-01'
LOOKBACK_DAYS = 7  # Research sampling window, not an enterprise authorization.


def read(path):
    return json.loads((DATA / path).read_text(encoding='utf-8-sig'))


def rows(path):
    with (DATA / path).open(encoding='utf-8-sig', newline='') as stream:
        yield from csv.DictReader(stream)


def require(ok, message):
    if not ok:
        raise ValueError(message)


def as_csv(records):
    out = io.StringIO()
    writer = csv.DictWriter(out, fieldnames=records[0], lineterminator='\n')
    writer.writeheader()
    writer.writerows(records)
    return out.getvalue()


def band(low, high, mostly_low='', mostly_high=''):
    lo, hi = D(low), D(high)
    require(bool(mostly_low) == bool(mostly_high), 'incomplete mostly band')
    a, b = (D(mostly_low), D(mostly_high)) if mostly_low else (lo, hi)
    require(0 < lo <= a <= b <= hi, (lo, hi, a, b))
    return dict(low_usd=lo, high_usd=hi, mostly_low_usd=a if mostly_low else None,
                mostly_high_usd=b if mostly_low else None, range_mid_usd=(lo + hi) / 2,
                reference_usd=(a + b) / 2, basis='mostly' if mostly_low else 'range')


def transport():
    mostly = {}
    for r in rows('research/mostly.csv'):
        t = (date.fromisoformat(r['week_monday']) + timedelta(days=1)).isoformat()
        require(t not in mostly, t)
        mostly[t] = r
    freight, capacity = [], []
    seen = set()

    def append(day, row, low, high, reported, miles, commodities, file, provenance, flags):
        lane = LANES[row['origin'], row['destination']]
        key = (day, lane)
        require(key not in seen and int(miles) > 0, key)
        seen.add(key)
        match = mostly.pop(day, None) if lane == 'return' else None
        if match:
            require((D(low), D(high)) == (D(match['low_usd']), D(match['high_usd'])), key)
        prices = band(low, high, match['mostly_low_usd'] if match else '',
                      match['mostly_high_usd'] if match else '')
        if match:
            require(prices['reference_usd'] == D(reported), key)
        if D(reported) != prices['range_mid_usd'] and 'midpoint_diff' not in flags:
            flags = '|'.join(filter(None, [flags, 'midpoint_diff']))
        meta = dict(report_date=day, lane=lane, origin=row['origin'], destination=row['destination'])
        source = dict(source_id='usda_rates', raw_file=file, raw_records=provenance)
        freight.append(dict(**meta, miles=int(miles), **prices, reported_midpoint_usd=reported,
                            commodity_mix=commodities, flags=flags,
                            mostly_source_id='lane_mostly' if prices['basis'] == 'mostly' else '', **source))
        code = int(row['availability']) if row['availability'] else None
        capacity.append(dict(**meta, availability=code, label=LEVELS[code] if code else None, **source))

    path = GALA + 'freight_2023.csv'
    for i, r in enumerate(rows(path), 1):
        append(r['date'][:10], r, r['weeklow'], r['weekhigh'], r['midpoint'], r['distance'],
               r['commodity'], path, i, '')
    for r in rows('market/weekly.csv'):
        if (r['origin'], r['destination']) in LANES and r['range_usable'] == '1':
            append(r['report_date'], r, r['low_usd'], r['high_usd'], r['reported_midpoint_usd'],
                   r['miles'], r['commodity_mix'], 'raw/usda-refrigerated-2024-2026.csv',
                   r['raw_records'], r['flags'])
    require(list(mostly) == ['2025-12-23'], 'check unmatched secondary source')
    return freight, capacity


def apples(sources):
    prices = {'WA': {}, 'LA': {}}
    excluded = []

    def add(side, t, season, values, source, digest=''):
        parts = band(*values)
        require(source.startswith('https://'), source)
        require(t not in prices[side], 'duplicate quote ' + t)
        prices[side][t] = dict(report_date=t, market=side, crop_year=season,
                               sku='WA_Gala_WAExtraFancy_tray_88_fine', unit='USD/carton', **parts,
                               source=source, sha256=digest)

    for r in rows(GALA + 'observations.csv'):
        for side in prices:
            p = side.lower() + '_'
            add(side, r[p + 'date'], r['wa_crop'] if side == 'WA' else '',
                [r[p + col] for col in ('low', 'high', 'mostly_low', 'mostly_high')],
                r[p + 'source'], r[p + 'sha256'])

    for path in ['produce/gala.csv', 'research/gala88_extra.csv']:
        for r in rows(path):
            if tuple(r[k] for k in ('origin_state', 'variety', 'grade', 'pack',
                                    'count_per_carton', 'appearance')) != SKU:
                continue
            side = {'shipping_point': 'WA', 'terminal': 'LA'}[r['market']]
            source = sources[r['source_id']]['url']
            if r.get('review') == 'check_column_continuation':
                excluded.append(dict(date=r['report_date'], market=side, reason='unverified_column', source=source))
                continue
            add(side, r['report_date'], r['season'],
                [r[k + '_usd_per_carton'] for k in ('low', 'high', 'mostly_low', 'mostly_high')], source)
    for r in rows(GALA + 'supplement.csv'):
        t, side = r['date'], r['market']
        if r['appearance'] != 'fine':
            reason = 'appearance_not_confirmed'
        elif t in prices[side]:
            prior = prices[side][t]
            require(prior['source'].split('#')[0] == r['source'].split('#')[0], t)
            for col in ('low', 'high', 'mostly_low', 'mostly_high'):
                if r[col]:
                    require(D(r[col]) == prior[col + '_usd'], t)
            reason = 'duplicate_report'
        else:
            add(side, t, '', [r[col] for col in ('low', 'high', 'mostly_low', 'mostly_high')],
                r['source'], r['sha256'])
            continue
        excluded.append(dict(date=t, market=side, reason=reason, source=r['source']))
    ordered = [sorted(v.values(), key=lambda r: r['report_date']) for v in prices.values()]
    return ordered[0], ordered[1], excluded


def cost_references(sources):
    vehicle = read('costs/vehicle.json')
    models = []
    for r in rows('research/marten.csv'):
        miles, expense, fuel = (D(r[k]) for k in ('total_miles_k', 'expenses_k_usd', 'fuel_taxes_k_usd'))
        require(0 < fuel < expense and miles > 0, r['period'])
        models.append(dict(period=r['period'], source_id=r['source_id'],
                           total_usd_per_mile=round(float(expense / miles), 6),
                           excluding_fuel_usd_per_mile=round(float((expense - fuel) / miles), 6),
                           hindsight_for_demo=r['source_id'] == 'marten_26q3'))
    cost = read(GALA + 'costs.json')
    positions = [dict(r, road_miles=int(r['road_miles'])) for r in rows('costs/positioning.csv')]
    return dict(use='external_reference_only', vehicle=vehicle, mixed_truckload_fleet=models,
                positioning=positions, handling=read('produce/handling.json'),
                third_party_terms=read('fees/uber_freight_usd.json'),
                warehouse_and_sorting={k: cost[k] for k in ('carton_layout','storage','wage','sorting')},
                stress_only={'market_transport_loss': cost['loss']},
                sources={k: sources[k] for k in ('atri','ornl','carb','la_sm','sea_yak','sea_la',
                         'wa_pack','usda_fob','usda_transit','uf_shipper','uf_carrier',
                         'marten_fy25','marten_26h1','marten_26q3')})

def replay(freight, buy, sell, diesel, capacity):
    """Bundle information by report date. Keep forward comparisons in a separate file."""
    def index(series):
        return {r['report_date']: r for r in series if r.get('lane', 'return') == 'return'}

    rates, local, fuel, supply = map(index, (freight, sell, diesel, capacity))
    dates = {r['wa_date']: r for r in rows(GALA + 'observations.csv')}
    features, followup = [], []
    for apple in buy:
        day = apple['report_date']
        # Offline snapshot at the start of the following day, ignoring intraday availability.
        cutoff = date.fromisoformat(day) + timedelta(days=1)
        point = dict(as_of=cutoff.isoformat(), purchase_date=day, purchase_usd_per_carton=apple['reference_usd'])
        for name, table, field in [('sale', local, 'reference_usd'), ('return_freight', rates, 'reference_usd'),
                                   ('diesel', fuel, 'usd_per_us_gallon')]:
            last = max((t for t in table if t <= day), default=None)
            point[name + '_date'] = last
            age = (cutoff - date.fromisoformat(last)).days if last else None
            point[name + '_age_days'] = age
            point[name + '_usd'] = table[last][field] if last and age <= LOOKBACK_DAYS else None
        point['availability'] = (supply[point['return_freight_date']]['availability']
                                 if point['return_freight_usd'] is not None else None)
        point['spread_usd_per_carton'] = (point['sale_usd'] - apple['reference_usd']
                                          if point['sale_usd'] is not None else None)
        features.append(point)
        if day in dates:
            later = dates[day]['la_date']
            lag = (date.fromisoformat(later) - date.fromisoformat(day)).days
            require(2 <= lag <= 5 and later in local, day)
            followup.append(dict(purchase_date=day, later_market_date=later, lag_days=lag,
                                 later_sale_usd_per_carton=local[later]['reference_usd'],
                                 later_spread_usd_per_carton=local[later]['reference_usd'] - apple['reference_usd']))
    return features, followup


def events():
    for case in read(GALA + 'rounds.json')['cases']:
        for n, e in enumerate(case['events'], 1):
            require(n == e['turn'], case['id'])
            yield dict(case_id=case['id'], inquiry_group='ga_memphis' if case['id'] in
                       ('ga','memphis') else case['id'], turn=n, post_period=case['post_period'],
                       side={'B': 'freight_buyer', 'C': 'carrier'}[e['side']], action=e['action'],
                       amount_usd=e['usd'], is_price_proposal=e['action'] in ('offer', 'counter'),
                       note=e.get('reason', ''), miles=case['miles'], case_context=case['note'],
                       source=case['source'], evidence='self_report')


def historical_example(freight, buy, sell, diesel, capacity):
    def previous(series, field, lane=None):
        r = max((r for r in series if r['report_date'] < PIVOT and
                 (lane is None or r['lane'] == lane)), key=lambda r: r['report_date'])
        age = date.fromisoformat(PIVOT) - date.fromisoformat(r['report_date'])
        return dict(report_date=r['report_date'], age_days=age.days, **{field: r[field]})

    example = dict(return_freight=previous(freight, 'reference_usd', 'return'),
                   outbound_freight=previous(freight, 'reference_usd', 'outbound'),
                   purchase_per_carton=previous(buy, 'reference_usd'),
                   sale_per_carton=previous(sell, 'reference_usd'),
                   weekly_diesel=previous(diesel, 'usd_per_us_gallon'),
                   return_availability=previous(capacity, 'availability', 'return'))
    results = read('research/results.json')
    require(results['reference_date'] == PIVOT and
            example['return_freight']['reference_usd'] == results['price']['reference_usd'], 'demo')
    scenario = read('research/scenario.json')
    budget = D(scenario['cartons']) * (
        example['sale_per_carton']['reference_usd'] * (1 - D(str(scenario['loss_pct'])) / 100)
        - example['purchase_per_carton']['reference_usd']
        - D(str(scenario['other_cost_and_retained_profit_per_carton_usd'])))
    require(budget == D(str(results['shipper']['budget'])), 'demo budget')
    return dict(as_of=PIVOT, use='historical_simulation_only', authorized=False,
                market_references=example, assumptions=scenario,
                modeled_shipper_headroom_before_freight_usd=budget,
                modeled_carrier_cycle_break_even_usd={
                    k: v['min_return_gross_to_break_even'] for k, v in results['carrier'].items()
                    if not v['hindsight_only']}, source='research/results.json')


def build():
    sources = read('sources.json')['sources'] | read('research/sources.json')['sources']
    freight, capacity = transport()
    buy, sell, excluded = apples(sources)
    diesel = [dict(report_date=r['week_of'], region=r['region'],
                   usd_per_us_gallon=D(r['diesel_usd_per_us_gallon']),
                   frequency='weekly', source_id=r['source_id'])
              for path in ['costs/west_coast_diesel_2023_2025.csv', 'costs/west_coast_diesel.csv']
              for r in rows(path)]
    require(all(r['usd_per_us_gallon'] > 0 and r['region'] == 'PADD5' for r in diesel), 'diesel')
    weeks = [date.fromisoformat(r['report_date']) for r in diesel]
    require(all(b - a == timedelta(days=7) for a, b in zip(weeks, weeks[1:])), 'diesel dates')
    tables = {'01_freight.csv': freight, '02_purchase.csv': buy, '03_sale.csv': sell,
              '04_diesel_weekly.csv': diesel, '05_capacity.csv': capacity}
    counts = {}
    output = {}
    for name, table in tables.items():
        table.sort(key=lambda r: (r['report_date'], r.get('lane', '')))
        keys = {(date.fromisoformat(r['report_date']), r.get('lane')) for r in table}
        require(len(keys) == len(table), name)
        counts[name] = dict(rows=len(table), start=table[0]['report_date'], end=table[-1]['report_date'])
        output[MARKET + name] = as_csv(table)
    output[MARKET + '06_cost_references.json'] = cost_references(sources)
    output[MARKET + 'sources.json'] = {k: sources[k] for k in
                                      ('usda_rates', 'usda_scope', 'lane_mostly', 'usda_aug25', 'eia')}
    output[AGENT + 'historical_example.json'] = historical_example(freight, buy, sell, diesel, capacity)
    inputs, future = replay(freight, buy, sell, diesel, capacity)
    output[AGENT + 'market_as_of.csv'] = as_csv(inputs)
    output[AGENT + 'evaluation_only.csv'] = as_csv(future)
    rounds = list(events())
    output[AGENT + 'negotiation_events.csv'] = as_csv(rounds)
    missing = {}
    catalog = list(rows('decision/catalog.csv'))
    require(len(catalog) == 15 and [r['path'] for r in catalog[:5]] ==
            [MARKET + name for name in tables], 'market catalog order')
    for path in ('02_operations/inputs.template.json', '03_authorization/rules.template.json'):
        template = read('decision/' + path)
        groups = {k: v['label'] for k, v in template.items() if k[:2].isdigit()}
        require([k[:2] for k in groups] == ['01','02','03','04','05'], path)
        require(list(groups.items()) == [(r['field_id'], r['label']) for r in catalog
                                        if r['path'] == path], 'catalog mismatch: ' + path)
        missing[path] = groups
    output['quality.json'] = dict(scope='offline_research', tables=counts,
        lanes={lane: sum(r['lane'] == lane for r in freight) for lane in LANES.values()},
        fuel_realtime_available=False, missing_business_groups=missing,
        as_of_rows=len(inputs), comparison_only_rows=len(future), lookback_days=LOOKBACK_DAYS,
        complete_market_rows=sum(all(v is not None for v in row.values()) for row in inputs),
        as_of_missing={k: sum(r[k] is None for r in inputs)
                       for k in ('sale_usd', 'return_freight_usd', 'diesel_usd', 'availability')},
        negotiation_event_count=len(rounds), excluded_apple_records=excluded,
        excluded_secondary_freight_dates=['2025-12-23'])
    return output


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    outputs = build()
    for name, content in outputs.items():
        if not isinstance(content, str):
            content = json.dumps(content, ensure_ascii=False, indent=2, default=float) + '\n'
        path = ROOT / name
        if args.check:
            require(path.is_file() and path.read_text(encoding='utf-8') == content, name)
        else:
            path.parent.mkdir(exist_ok=True)
            path.write_bytes(content.encode('utf-8'))
    print('Checked' if args.check else 'Built', len(outputs), 'files')


if __name__ == '__main__':
    main()
