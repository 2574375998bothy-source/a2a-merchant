"""Reproduce the September 1 scenario offline after running the parent data build."""
import argparse
import csv
import json
from datetime import date, timedelta
from decimal import Decimal as D, ROUND_CEILING, ROUND_HALF_UP
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def rows(path):
    with (ROOT / path).open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def read(path):
    return json.loads((ROOT / path).read_text(encoding="utf-8"), parse_float=D, parse_int=D)


def require(ok, label):
    if not ok:
        raise ValueError(label)


def money(n, mode=ROUND_HALF_UP):
    return float(D(n).quantize(D(".01"), rounding=mode))


def reference():
    # The secondary table labels Mondays. USDA's CSV uses Tuesdays.
    rates = {date.fromisoformat(r["report_date"]): r for r in rows("../market/west_coast.csv")}
    common = changed = 0
    unmatched, dates = [], []
    for row in rows("mostly.csv"):
        day = date.fromisoformat(row["week_monday"]) + timedelta(days=1)
        require(day.weekday() == 1, "date alignment")
        if day not in rates:
            unmatched.append(day.isoformat())
            continue
        primary = rates[day]
        low, high = D(row["low_usd"]), D(row["high_usd"])
        require((low, high) == (D(primary["return_low_usd"]), D(primary["return_high_usd"])), day)
        a, b = D(row["mostly_low_usd"] or low), D(row["mostly_high_usd"] or high)
        require(low <= a <= b <= high and (a+b)/2 == D(primary["return_reported_midpoint_usd"]), day)
        common += 1
        changed += (a+b) != (low+high)
        if date(2026,7,21) <= day <= date(2026,8,25):
            require((a,b) == (2500,2900), day)
            dates.append(day.isoformat())
    require((common,changed,unmatched) == (51,35,["2025-12-23"]), "weekly cross-check")
    require(len(set(dates)) == 6, "price history")
    pivot = rates[date(2026,8,25)]
    last = rates[date(2026,12,8)]
    require(all(D(pivot[f"prior_{w}_median_usd"]) == 2700 for w in (1,4,8)), "prior medians")
    return dict(source_ids=["usda_aug25","lane_mostly"], weekly_matches=common,
                matches_explaining_midpoint_difference=changed, unpaired_tuesdays=unmatched,
                prior_reports=dates, mostly_band_usd=[2500,2900],
                reference_usd=int(D(pivot["return_reported_midpoint_usd"])),
                dec08_comparison_only_usd=int(D(last["return_reported_midpoint_usd"])))


def costs(b, s, rate):
    v = b["vehicle"]
    groups = v["fuel_economy"]["groups"]
    e = groups[int(s["empty_group"])]["mpg_us"]
    l = groups[int(s["loaded_group"])]["mpg_us"]
    reefer = s["hours_per_loaded_leg"] * v["refrigeration"]["diesel_us_gal_per_operating_hour"]
    price = b["diesel"]["usd_per_us_gallon"]
    positions = {r["source_id"]: r["road_miles"] for r in b["positioning"]}
    a, z, direct = (positions[k] for k in ("la_sm", "sea_yak", "sea_la"))
    up, down = (b["freight"][k]["miles"] for k in ("outbound","return"))
    results = {}
    scenarios = {"atri":v["operating"]["excluding_fuel_usd_per_mile"]}
    for r in rows("marten.csv"):
        k = r["source_id"]
        expenses = D(r["expenses_k_usd"])
        parts = [v for key,v in r.items() if key.endswith("_k_usd")
                 and key not in ("revenue_k_usd","expenses_k_usd","operating_profit_k_usd")]
        require(sum(map(D,parts)) == expenses == D(r["revenue_k_usd"])-D(r["operating_profit_k_usd"]),k)
        miles = D(r["total_miles_k"])
        scenarios[k] = (expenses-D(r["fuel_taxes_k_usd"]))/miles
        results[k] = dict(reported_blended_cost_per_mile=round(float(expenses/miles),6),
                          nonfuel_excluding_equipment_gain_per_mile=round(float(scenarios[k]-D(r["equipment_gain_credit_k_usd"])/miles),6))
    net_rate = rate - s["backhaul_deductions_usd"]
    for k,n in scenarios.items():
        empty = direct*(n+price/e)
        back = (z+down)*n+price*(z/e+down/l+reefer)
        front = (a+up)*n+price*(a/e+up/l+reefer)
        total = back+front
        results.setdefault(k,{}).update(
            hindsight_only=k=="marten_26q3", nonfuel_per_mile=round(float(n),6),
            direct_empty=money(empty), backhaul=money(back), cycle=money(total),
            additional_allocated_cost=money(back-empty),
            improvement_vs_empty=money(net_rate-back+empty),
            cycle_balance=money(s["outbound_net_receipts_usd"]+net_rate-total),
            min_outbound_net_to_break_even=money(total-net_rate,ROUND_CEILING),
            min_return_gross_to_break_even=money(total-s["outbound_net_receipts_usd"]+s["backhaul_deductions_usd"],ROUND_CEILING))
    return results


def buyer(b,s,rate):
    pair = next(x for x in b["gala_per_carton"] if x["count_per_carton"]==88 and x["appearance"]=="fine")
    buy = pair["shipping_point"]["derived_center_usd"]
    sell = pair["terminal"]["derived_center_usd"]
    qty = s["cartons"]
    units = qty * (1-s["loss_pct"]/100)
    require(units>0 and units<=qty,"quantity and shrink")
    charge = rate+s["extra_charges_usd"]
    cost = qty*(buy+s["other_cost_and_retained_profit_per_carton_usd"])
    return dict(budget=money(sell*units-cost), headroom=money(sell*units-cost-charge),
                min_sale_per_sellable_carton=money((charge+cost)/units,ROUND_CEILING),
                freight_per_loaded_carton=money(rate/qty))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check",action="store_true")
    args = parser.parse_args()
    b, s = read("../integrated/yakima_la.json"), read("scenario.json")
    ref = reference()
    rate = D(ref["reference_usd"])
    require(b["reference_date"]=="2026-09-01" and b["freight"]["report_date"]=="2026-08-25","reference dates")
    require(rate==b["freight"]["return"]["center_usd"]==2700,"anchor")
    neg = read("negotiation.json")
    assist = neg["assistance"]
    require(assist["ai_first"]+assist["rep_after_ai"]==assist["combined"],"negotiation savings")
    case = neg["dispatch_record"]
    require(case["gross_usd"]-case["dispatch_fee_usd"]==case["after_dispatch_usd"],"dispatch amounts")
    sources = read("sources.json")["sources"]
    for row in rows("marten.csv")+rows("gala88_extra.csv"):
        require(row["source_id"] in sources, row["source_id"])
    out = dict(reference_date=b["reference_date"],use="research_only_not_an_authorized_quote",
               currency="USD", price=ref, shipper=buyer(b,s,rate), carrier=costs(b,s,rate))
    text = json.dumps(out,ensure_ascii=False,indent=2)+"\n"
    path = ROOT/"results.json"
    if args.check:
        require(path.read_text(encoding="utf-8")==text, "stale results.json")
    else:
        path.write_bytes(text.encode("utf-8"))
    print(text)


if __name__=="__main__":
    main()
