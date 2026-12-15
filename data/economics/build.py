"""Rebuild the offline economics register. Python 3.10+, no network or app imports."""
import argparse
import calendar
import csv
import hashlib
import io
import json
import re
from collections import Counter
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DOC = ROOT / "docs/economics"
FACTORS = DOC / "decision-factors.csv"
RULES = DOC / "double-counting.md"
MARKET = "data/decision/01_market/"
SERIES = {
    "wa": "02_purchase.csv", "la": "03_sale.csv", "change": "03_sale.csv",
    "freight": "01_freight.csv", "capacity": "05_capacity.csv", "route": "01_freight.csv",
    "diesel": "04_diesel_weekly.csv",
}
# Only the files below may supply values. No as-of labels, scenarios or integrated demo.
FILES = {k: MARKET + v for k, v in SERIES.items()}
for names, path in [
    ("sizewa sizela", "data/produce/gala.csv"),
    ("pack temp", "data/produce/handling.json"),
    ("layout bruise india warehouse labor sort", "data/research/gala/costs.json"),
    ("atri mpg tru", "data/costs/vehicle.json"),
    ("ufS ufC", "data/fees/uber_freight_usd.json"),
    ("empty pickup", MARKET + "06_cost_references.json"),
    ("mr", "data/research/marten.csv"),
    ("mostly", "data/research/mostly.csv"),
    ("ops", "data/decision/02_operations/inputs.template.json"),
    ("policy", "data/decision/03_authorization/rules.template.json"),
    ("gap", "docs/economics/decision-factors.csv"),
]:
    FILES.update(dict.fromkeys(names.split(), path))

STATS = ("minimum", "p10", "lower_reference", "central_reference", "upper_reference", "p90", "maximum")
UNITS = set("USD/carton USD/lot carton pct pct_fruit USD/pallet USD/pallet-day USD/truck carton/pallet "
            "pallet-day USD/h fruit/person-h USD/acre-year USD/event USD/site min USD/stop timestamp h "
            "day pct/year USD USD/order pct/h level lb/carton degF boolean mi USD/trip USD/USgal "
            "mi/USgal USD/mi USgal/h USD/truck-day USD/step USD/day USD/cycle lb".split())
USE = {"A": "公开行情观察", "B": "换算与核对", "C": "仅压力测试",
       "D": "需本侧独立合成或推导", "E": "资料不足，关键项停止自动判断"}
HISTORY = {"A": "offline_description", "B": "offline_reference", "C": "stress_only",
           "D": "synthetic_only", "E": "blocked"}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def unique(pairs):
    d = dict(pairs)
    require(len(d) == len(pairs), "duplicate JSON key")
    return d


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"), parse_float=Decimal, object_pairs_hook=unique)


def inputs():
    return read_csv(HERE / "catalog.csv"), read_json(HERE / "sources.json")


def period(value, end=False):
    """Preserve partial dates. Bounds are for validation, not invented publication days."""
    require(isinstance(value, str) and re.fullmatch(r"\d{4}(-\d{2}(-\d{2})?)?", value), str(value))
    parts = list(map(int, value.split("-")))
    y = parts[0]
    m = parts[1] if len(parts) > 1 else (12 if end else 1)
    d = parts[2] if len(parts) > 2 else (calendar.monthrange(y, m)[1] if end else 1)
    return date(y, m, d)


def validate_source(key, s):
    require(key in FILES or not s.get("file"), key)
    require("observation_date" in s and "publication_date" in s, key + " dates")
    require(s.get("file") == FILES.get(key), key + " unexpected file")
    for field in ("name", "organization", "locator", "geographic_scope", "business_scope", "limitations"):
        require(s.get(field), key + " " + field)
    require(s.get("source_class") in USE, key)
    if s["source_class"] in "ABC":
        require(s.get("url"), key + " URL")
    else:
        require(key in ("gap", "ops", "policy") and s["raw_values"] is None, key)
    for field, val in s.items():
        if field.endswith("url") and val:
            link = urlsplit(val)
            require(link.scheme == "https" and link.hostname, key + " URL")
    retrieved = date.fromisoformat(s["retrieved_on"])
    published = s["publication_date"]
    if published:
        require(period(published) <= retrieved, key + " future publication")
    if s.get("effective_date"):
        require(published and period(published) <= period(s["effective_date"]) <= retrieved, key + " effect")
    if s["observation_date"]:
        dates = s["observation_date"].split("/")
        last = period(dates[-1], True)
        require(len(dates) <= 2 and period(dates[0]) <= last <= retrieved, key + " observation")
        if published:
            require(last <= period(published, True), key + " report precedes observation")


def number(value):
    try:
        x = Decimal(str(value))
    except InvalidOperation as exc:
        raise ValueError(str(value)) from exc
    require(x.is_finite() and x >= 0, str(value))
    return x


def fmt(n):
    return format(n, "f") if isinstance(n, Decimal) else n


def quantile(sorted_sample, p):
    pos = Decimal(len(sorted_sample) - 1) * p / 100
    i = int(pos)
    lo = sorted_sample[i]
    return lo + (sorted_sample[min(i+1, len(sorted_sample)-1)] - lo) * (pos - i)


def summarize(values, unit):
    stats = dict.fromkeys(STATS)
    if not values:
        return None, stats
    data = sorted(values)
    if unit in ("pct", "pct_fruit"):
        require(data[-1] <= 100, "percentage")
    if len(set(data)) == 1:
        stats["central_reference"] = fmt(data[0])
    elif unit == "level":
        require(all(x in range(1, 6) for x in data), "availability")
        stats["central_reference"] = fmt(data[(len(data)-1)//2])
    else:
        require(len(data) >= 10, "insufficient series for a distribution")
        stats = {k: fmt(quantile(data, p)) for k, p in zip(STATS, (0, 10, 25, 50, 75, 90, 100))}
        require(list(map(Decimal, stats.values())) == sorted(map(Decimal, stats.values())), "range")
    return len(data), stats


def market(key, s, field, records, audit):
    rows = [r for r in records if r.get("lane", "return") == "return"]
    series = {}
    for r in rows:
        day = date.fromisoformat(r["report_date"])
        require(day not in series, key + " duplicate day")
        if key in ("wa", "la", "change"):
            require(r["sku"] == "WA_Gala_WAExtraFancy_tray_88_fine" and r["unit"] == "USD/carton"
                    and r["market"] == ("WA" if key == "wa" else "LA"), key + " SKU")
            require(r["source"].startswith("https://") and (not r["sha256"] or
                    re.fullmatch("[0-9a-f]{64}", r["sha256"])), key + " document")
        if key == "diesel":
            require(r["region"] == "PADD5" and r["frequency"] == "weekly", "diesel units")
        if "reference_usd" in r:
            low, high = number(r["low_usd"]), number(r["high_usd"])
            require((low+high)/2 == number(r["range_mid_usd"]), key + " full band")
            a, b = r["mostly_low_usd"], r["mostly_high_usd"]
            require(bool(a) == bool(b) and r["basis"] == ("mostly" if a else "range"), key + " basis")
            left, right = (number(a), number(b)) if a else (low, high)
            require(low <= left <= right <= high and (left+right)/2 == number(r["reference_usd"]), key + " band")
        value = number(r["reference_usd" if field == "abs7" else field])
        require(value > 0, key + " nonpositive")
        series[day] = value
    start, end = min(series), max(series)
    require(s["observation_date"] == f"{start}/{end}", key + " snapshot changed, review period")
    detail = {"input_rows": len(records), "selected": len(rows), "from": str(start), "through": str(end)}
    if "source" in rows[0]:
        detail["missing_document_hash"] = [r["report_date"] for r in rows if not r["sha256"]]
    if key == "freight":
        detail["flags"] = dict(Counter(r["flags"] or "none" for r in rows))
        detail["reference_basis"] = dict(Counter(r["basis"] for r in rows))
    if key == "capacity":
        detail["level_frequency"] = dict(Counter(str(v) for v in series.values()))
    if field == "abs7":
        lag = timedelta(days=7)
        series = {d: abs(v-series[d-lag]) for d, v in series.items() if d-lag in series}
        detail["without_exact_prior_week"] = len(rows) - len(series)
        detail["first_pair_end"] = str(min(series))
        detail["last_pair_end"] = str(max(series))
    audit[key] = detail
    return list(series.values())


def resolve(sid, spec, records, sources, audit):
    raw = spec["raw"]
    if not raw.startswith("@"):
        return [number(raw)]
    field = raw[1:]
    if sid in SERIES:
        return market(sid, sources[sid], field, records, audit)
    if sid in ("sizewa", "sizela"):
        def midpoint(count, label="fine"):
            r, = [row for row in records if row["count_per_carton"] == str(count) and row["appearance"] == label
                  and row["report_date"] == sources[sid]["observation_date"] and row["variety"] == "Gala"
                  and row["source_id"] == ("usda_fob" if sid == "sizewa" else "usda_terminal")
                  and row["grade"] == "WA Extra Fancy" and row["pack"] == "cartons tray pack"]
            prefix = "mostly_" if r["mostly_low_usd_per_carton"] else ""
            return sum(number(r[prefix+k+"_usd_per_carton"]) for k in ("low", "high"))/2
        return [midpoint(88) - midpoint(88, "unspecified") if field == "appearance" else midpoint(72)-midpoint(88)]
    if sid == "mr":
        r, = [r for r in records if r["source_id"] == "marten_26h1" and r["period"] == "2026-H1"]
        expense = number(r["expenses_k_usd"])
        require(expense == number(r["revenue_k_usd"]) - Decimal(r["operating_profit_k_usd"]), "Marten ledger")
        amount = number(r["depreciation_k_usd"]) if field == "depreciation" else expense-number(r["fuel_taxes_k_usd"])
        miles = number(r["total_miles_k"])
        require(miles > 0, "Marten mileage")
        return [(amount/miles).quantize(Decimal("0.000001"))]
    require(not field.startswith(("assumptions.", "mixed_truckload_fleet.")), "not a source field")
    value = records
    for token in field.split("."):
        value = value[int(token) if token.isdigit() else token]
    return [number(value)]


def rules():
    result = {}
    for line in RULES.read_text(encoding="utf-8").splitlines():
        if line.startswith("| X"):
            key, *parts = [x.strip() for x in line.strip("|").split("|")]
            require(len(parts) == 6 and all(parts) and key not in result, key + " rule")
            result[key] = parts
    require(set(result) == {f"X{i:02d}" for i in range(1, 16)}, "cost checks")
    return result


def as_json(obj):
    return json.dumps(obj, indent=2, sort_keys=True, ensure_ascii=False, allow_nan=False) + "\n"


def produce(catalog, sources):
    factors = read_csv(FACTORS)
    by_factor = {r["factor_id"]: r for r in factors}
    require(len(factors) == len(by_factor) == 44, "review factor coverage")
    checks = rules()
    files = {FACTORS, RULES, HERE/"sources.json", HERE/"catalog.csv"}
    tables = {}
    for key, s in sources.items():
        validate_source(key, s)
        if s["file"]:
            path = ROOT / s["file"]
            require(path.is_file() and path.resolve().is_relative_to(ROOT), s["file"])
            files.add(path)
            if s["raw_values"] and path not in tables:
                tables[path] = read_csv(path) if path.suffix == ".csv" else read_json(path)
    require(set(FILES) <= set(sources), "missing source")
    result, ranges, audit = [], {}, {}
    used = set()
    for c in catalog:
        require(None not in c and all(v and v.strip() == v for v in c.values()), "catalog field")
        pid, sid, grade, unit = (c[k] for k in ("parameter_id", "source_id", "source_class", "unit"))
        require(re.fullmatch(r"[SC]\d\d\.[a-z][a-zA-Z0-9]*", pid) and pid not in ranges, pid)
        fid, metric = pid.split(".")
        require(fid in by_factor and sid in sources and unit in UNITS and c["rule"] in checks, pid)
        f, s = by_factor[fid], sources[sid]
        require(f["owner"] == ("shipper" if fid[0] == "S" else "carrier")
                and f["implementation_priority"] in ("P0", "P1", "P2"), fid)
        require(s["source_class"] == grade and (grade != "A" or sid in ("wa", "la", "freight", "capacity")), pid)
        spec = (s["raw_values"] or {}).get(metric)
        values = []
        if grade in "ABC":
            require(spec and spec["unit"] == unit and (sid, metric) not in used, pid + " source or unit")
            records = tables[ROOT/s["file"]] if s["file"] else None
            values = resolve(sid, spec, records, sources, audit)
            require(values, pid + " no raw data")
            used.add((sid, metric))
            status = "point" if len(set(values)) == 1 else ("ordinal" if unit == "level" else "series")
        else:
            require(spec is None and sid in ({"gap"} if grade == "E" else {"ops", "policy"}), pid + " unavailable")
            status = "synthetic_required" if grade == "D" else "unknown"
        size, stats = summarize(values, unit)
        dtype = unit if unit in ("boolean", "timestamp") else (
            "ordinal" if unit == "level" else "integer" if unit == "carton" else "decimal")
        topic, allowed, exclude, covered, event, stop = checks[c["rule"]]
        visibility = "公开参考" if grade in "ABC" else "本侧私有或待核"
        if pid in ("S02.request", "S21.required", "S10.pickup") or metric.startswith("quote") and sid == "policy":
            visibility = "仅订舱必要值共享"
        observation_date = s["observation_date"]
        if sid == "change":
            observation_date = audit[sid]["first_pair_end"] + "/" + audit[sid]["last_pair_end"]
        row = {
            "parameter_id": pid, "factor_id": fid, "owner": f["owner"],
            "parameter_name_zh": c["parameter_name_zh"], "parameter_name_en": c["parameter_name_en"],
            "category": f["category"], "description": c["description"], "unit": unit, "data_type": dtype,
            "source_class": grade, "source_id": sid, "observation_date": observation_date,
            "publication_date": s["publication_date"], "effective_date": s.get("effective_date"),
            "geographic_scope": s["geographic_scope"], "sample_size": size, **stats,
            "value_status": status, "visibility": visibility, "decision_usage": USE[grade],
            "historical_usage": HISTORY[grade], "included_costs": covered, "excluded_costs": exclude,
            "double_count_risk": topic + " · " + f["double_count_risk"], "rule": c["rule"],
            "can_combine": allowed, "trigger": event, "stop_if": stop,
            "implementation_priority": f["implementation_priority"], "limitations": s["limitations"],
            "classification_reason": s["business_scope"] + " · " + s["limitations"],
        }
        result.append(row)
        ranges[pid] = {k: row[k] for k in ("unit", "sample_size", "source_class", "source_id",
                       "value_status", "historical_usage", "observation_date", "publication_date",
                       "effective_date", *STATS)}
    require({r["factor_id"] for r in result} == set(by_factor), "unmapped factor")
    require(used == {(sid, k) for sid, s in sources.items() for k in (s["raw_values"] or {})}, "unused metric")
    require({c["rule"] for c in catalog} == set(checks), "unused cost rule")
    rate = {pid: Decimal(r["central_reference"]) for pid, r in ranges.items() if r["central_reference"] is not None}
    require(sum(rate[r["parameter_id"]] for r in result if r["source_id"] == "parts")
            == rate["C15.total"] == rate["C15.nonfuel"] + rate["C03.fuel"], "ATRI reconciliation")
    require(rate["S21.tempLow"] <= rate["S21.tempHigh"], "temperature range")
    require(all(r["central_reference"] is None for r in result if r["source_class"] in "DE"), "private value")
    stats = {
        "scope": "offline_only", "factors": len(factors), "parameters": len(result),
        "sources": len(sources), "market": audit, "rules": len(checks),
        "by_class": Counter(r["source_class"] for r in result),
        "by_priority": {p: {g: sum(r["implementation_priority"] == p and r["source_class"] == g
                              for r in result) for g in USE} for p in ("P0", "P1", "P2")},
        "by_owner": Counter(r["owner"] for r in result),
        "by_status": Counter(r["value_status"] for r in result),
        "publication_unknown": sorted(k for k, s in sources.items() if not s["publication_date"]),
        "missing_by_factor": {k: [r["parameter_id"] for r in result if r["factor_id"] == k
                                  and r["source_class"] in "DE"] for k in by_factor},
        "input_sha256_lf": {f.relative_to(ROOT).as_posix():
                            hashlib.sha256(f.read_bytes().replace(b"\r\n", b"\n")).hexdigest() for f in files},
    }
    out = io.StringIO(newline="")
    writer = csv.DictWriter(out, fieldnames=list(result[0]), lineterminator="\n")
    writer.writeheader()
    for row in result:
        writer.writerow({k: "null" if v is None else v for k, v in row.items()})
    return {"parameters.csv": out.getvalue(), "quality.json": as_json(stats),
            "parameter-ranges.json": as_json({"scope": "offline_only", "method": "linear (n-1)p, P25/P50/P75",
                                              "parameters": ranges})}


def verify(output, directory):
    for name, expected in output.items():
        path = directory / name
        require(path.is_file() and path.read_text(encoding="utf-8") == expected, name + " missing or changed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="validate without writing")
    args = parser.parse_args()
    output = produce(*inputs())
    if args.check:
        verify(output, HERE)
    else:
        for name, text in output.items():
            (HERE / name).write_text(text, encoding="utf-8", newline="\n")
    summary = json.loads(output["quality.json"])
    print("Checked" if args.check else "Built", len(output), "files.", summary["parameters"],
          "parameters", summary["by_class"], summary["by_priority"])


if __name__ == "__main__":
    main()
