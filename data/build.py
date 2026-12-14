"""Offline build/check for the US refrigerated transport research snapshot (Python 3.9+)."""
import argparse
import csv
import hashlib
import io
import json
from collections import Counter
from datetime import date
from decimal import Decimal as D
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parent
RAW = ROOT / 'raw/usda-refrigerated-2024-2026.csv'
RETURN = ('YAKIMA VALLEY AND WENATCHEE DISTRICT, WASHINGTON', 'LOS ANGELES')
OUTBOUND = ('SANTA MARIA CALIFORNIA', 'SEATTLE')


def check(ok, detail):
    if not ok:
        raise ValueError(detail)


def read_json(path):
    return json.loads((ROOT / path).read_text(encoding='utf-8'))


def read_csv(path):
    with (ROOT / path).open(encoding='utf-8-sig', newline='') as stream:
        return list(csv.DictReader(stream))


def as_csv(rows):
    stream = io.StringIO(newline='')
    writer = csv.DictWriter(stream, fieldnames=list(rows[0]), lineterminator='\n')
    writer.writeheader()
    writer.writerows(rows)
    return stream.getvalue()


def number(value):
    return D(value) if value else None


def weekly(sources):
    check(hashlib.sha256(RAW.read_bytes()).hexdigest() == sources['usda_rates']['sha256'],
          'USDA snapshot changed. Verify the new file and version its source first.')
    grouped = {}
    raw = read_csv(RAW)
    for record, row in enumerate(raw, 1):
        # Keep region aliases only if every other input field agrees.
        key = tuple((k, v) for k, v in row.items() if k != 'region')
        item = grouped.setdefault(key, (row, set(), []))
        item[1].add(row['region'])
        item[2].append(str(record))

    cleaned = []
    counts = Counter()
    for row, regions, records in grouped.values():
        day = date.fromisoformat(row['date'][:10])
        lo, hi = number(row['weeklow']), number(row['weekhigh'])
        miles, mid = number(row['distance']), number(row['midpoint'])
        status = int(row['availability'])
        check(1 <= status <= 5 and lo > 0 and (hi is None or lo <= hi), records)
        check(miles is None or miles > 0, records)
        center = (lo + hi) / 2 if hi is not None else None
        flags = []
        if hi is None:
            flags.append('missing_high')
        elif hi > lo * 3:
            flags.append('review_range')
        if miles is None:
            flags.append('missing_distance')
        if mid != center:
            flags.append('midpoint_diff')
        if len(records) > 1:
            flags.append('merged_region')
        if str(day.year) != row['year']:
            flags.append('source_year_diff')
        usable = hi is not None and hi <= lo * 3
        counts.update(flags)
        cleaned.append(dict(
            source_id='usda_rates', raw_records='|'.join(records), report_date=day.isoformat(),
            regions='|'.join(sorted(regions)), origin=row['origin'].strip(),
            destination=row['destination'].strip(), commodity_mix=row['commodity'].strip(),
            miles=miles, low_usd=lo, high_usd=hi, reported_midpoint_usd=mid,
            center_usd=center, reported_usd_per_mile=row['rpm'],
            center_usd_per_mile=(center / miles).quantize(D('0.000001')) if usable and miles else None,
            availability=status, range_usable=int(usable), flags='|'.join(flags)))
    cleaned.sort(key=lambda r: (r['report_date'], r['origin'], r['destination']))
    quality = dict(raw_records=len(raw), cleaned_records=len(cleaned),
                   merged_extra_records=len(raw)-len(cleaned),
                   usable_ranges=sum(r['range_usable'] for r in cleaned),
                   flags=dict(sorted(counts.items())))
    return cleaned, quality


def corridor(cleaned, quality):
    def index(route):
        rows = [r for r in cleaned if (r['origin'], r['destination']) == route]
        check(all(r['range_usable'] and r['miles'] for r in rows), route)
        by_date = {r['report_date']: r for r in rows}
        check(len(rows) == len(by_date), f'Ambiguous lane observations: {route}')
        return by_date

    south, north = index(RETURN), index(OUTBOUND)
    result, history = [], []
    for day, row in sorted(south.items()):
        other = north.get(day, {})
        data = {'report_date': day}
        for prefix, obs in [('return', row), ('outbound', other)]:
            for field in ('raw_records', 'miles', 'low_usd', 'high_usd', 'reported_midpoint_usd',
                          'center_usd', 'availability', 'flags'):
                data[f'{prefix}_{field}'] = obs.get(field)
        data['previous_report_date'] = result[-1]['report_date'] if result else None
        for n in (1, 4, 8, 13):
            data[f'prior_{n}_median_usd'] = median(history[-n:]) if len(history) >= n else None
        history.append(row['center_usd'])
        result.append(data)
    check(len(result) == 152 and len(north) == 31 and north.keys() <= south.keys(), 'lane coverage')
    quality['corridor'] = dict(return_periods=len(result), paired_periods=len(north),
                               first=result[0]['report_date'], last=result[-1]['report_date'],
                               midpoint_differences=sum(r['return_reported_midpoint_usd'] !=
                                                        r['return_center_usd'] for r in result))
    quality['prior_center_in_range_common_sample'] = {
        str(n): sum(r['return_low_usd'] <= r[f'prior_{n}_median_usd'] <= r['return_high_usd']
                    for r in result[13:]) for n in (1, 4, 8, 13)}
    quality['common_sample_periods'] = len(result) - 13
    return result


def matching_prices(rows):
    # Match only identical product descriptors. Date and crop season remain visible.
    def by_market(market):
        selected = [r for r in rows if r['market'] == market]
        indexed = {tuple(r[k] for k in ('origin_state', 'variety', 'grade', 'pack',
                                       'count_per_carton', 'appearance')): r for r in selected}
        check(len(indexed) == len(selected), 'Select a date before matching more apple reports.')
        return indexed

    def quote(r):
        lo, hi = D(r['low_usd_per_carton']), D(r['high_usd_per_carton'])
        check(lo <= hi and bool(r['mostly_low_usd_per_carton']) ==
              bool(r['mostly_high_usd_per_carton']), r)
        mostly = bool(r['mostly_low_usd_per_carton'])
        if mostly:
            a, b = D(r['mostly_low_usd_per_carton']), D(r['mostly_high_usd_per_carton'])
            check(lo <= a <= b <= hi, r)
            lo, hi = a, b
        return dict(source_id=r['source_id'], report_date=r['report_date'], season=r['season'] or None,
                    band='mostly' if mostly else 'range', low_usd=float(lo), high_usd=float(hi),
                    derived_center_usd=float((lo + hi) / 2))

    origin, terminal = by_market('shipping_point'), by_market('terminal')
    for row in rows:
        quote(row)
    pairs = []
    for key in sorted(origin.keys() & terminal.keys()):
        a, b = quote(origin[key]), quote(terminal[key])
        gap = (date.fromisoformat(b['report_date']) - date.fromisoformat(a['report_date'])).days
        pairs.append(dict(state=key[0], variety=key[1], grade=key[2], pack=key[3],
                          count_per_carton=int(key[4]), appearance=key[5], days_between=gap,
                          shipping_point=a, terminal=b))
    return pairs


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='compare without writing')
    args = parser.parse_args()
    sources = read_json('sources.json')['sources']

    def validate_sources(item):
        if isinstance(item, list):
            for child in item:
                validate_sources(child)
        elif isinstance(item, dict):
            if 'source_id' in item:
                check(item['source_id'] in sources, item['source_id'])
            for child in item.values():
                validate_sources(child)

    full, quality = weekly(sources)
    lanes = corridor(full, quality)
    apples = read_csv('produce/gala.csv')
    prices = matching_prices(apples)
    diesel = read_csv('costs/west_coast_diesel.csv')
    dates = [date.fromisoformat(r['week_of']) for r in diesel]
    check(len(dates) == 49 and all((b-a).days == 7 for a,b in zip(dates, dates[1:])), 'EIA dates')
    check(all(D(r['diesel_usd_per_us_gallon']) > 0 for r in diesel), 'EIA price')
    check(len(apples) == 16 and [p['count_per_carton'] for p in prices] == [72, 88], 'Gala pairs')
    positioning = read_csv('costs/positioning.csv')
    for r in positioning:
        r['road_miles'] = int(r['road_miles'])
    fees = read_json('fees/uber_freight_usd.json')
    context = read_json('context/benchmarks.json')
    for obj in [apples, diesel, context, fees]:
        validate_sources(obj)
    # Strictly earlier reports. Publication timestamps are not in the weekly export.
    reference = '2026-09-01'
    market = max((r for r in lanes if r['report_date'] < reference), key=lambda r: r['report_date'])
    fuel = max((r for r in diesel if r['week_of'] < reference), key=lambda r: r['week_of'])
    check(all(p[side]['report_date'] < reference for p in prices for side in ('terminal','shipping_point')), 'apple dates')
    bundle = dict(
        schema_version=1, use='research_only', currency='USD', reference_date=reference,
        source_catalog='sources.json',
        freight=dict(source_id='usda_rates', scope_source_id='usda_scope', unit='USD_per_truckload',
                     report_date=market['report_date'], includes_broker_fees=True),
        gala_per_carton=prices, product=read_json('produce/handling.json'),
        positioning=positioning, vehicle=read_json('costs/vehicle.json'),
        diesel=dict(source_id=fuel['source_id'], week_of=fuel['week_of'], region=fuel['region'],
                    usd_per_us_gallon=float(fuel['diesel_usd_per_us_gallon'])),
        fee_reference_only=fees,
        missing_business_inputs={
            'shipper': ['contract_buy_and_sell_prices','cartons','shrinkage','other_costs',
                        'target_profit','approved_budget','available_alternative'],
            'carrier': ['outbound_net_receipt','actual_route_and_consumption','reefer_hours',
                        'incremental_costs','opportunity_contribution','target_profit','approved_rate_card'],
            'joint': ['payload_and_capacity','temperature_instructions','appointments','driver_availability',
                      'agreed_fees_and_caps','approval_scope','quote_expiry']})
    for prefix, route in [('return',RETURN),('outbound',OUTBOUND)]:
        bundle['freight'][prefix] = dict(origin=route[0], destination=route[1],
            **{k: market[f'{prefix}_{k}'] for k in ('raw_records','miles','low_usd','high_usd',
                                                     'center_usd','availability')})
    validate_sources(bundle)
    check(market['report_date'] == '2026-08-25' and fuel['week_of'] == '2026-08-31', 'reference cutoffs')
    check(quality['prior_center_in_range_common_sample'] == {'1':127, '4':119, '8':106, '13':103},
          'rolling reference regression')

    def encode(value):
        return json.dumps(value, indent=2, ensure_ascii=False, default=float) + '\n'

    outputs = {'market/weekly.csv': as_csv(full), 'market/west_coast.csv': as_csv(lanes),
               'integrated/yakima_la.json': encode(bundle), 'quality.json': encode(quality)}
    for path, text in outputs.items():
        dest = ROOT / path
        if args.check:
            check(dest.exists() and dest.read_bytes() == text.encode('utf-8'), f'Stale output: {path}')
        else:
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(text.encode('utf-8'))
    print('Checked' if args.check else 'Built', len(outputs), 'files.')
    print(encode(quality))


if __name__ == '__main__':
    main()
