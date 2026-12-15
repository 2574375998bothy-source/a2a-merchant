"""01.5.4B. Local structural comparisons only. --evaluate is a separate, post-decision job."""
import argparse
from collections import Counter, defaultdict
from copy import deepcopy
import csv
from datetime import date, datetime, time, timedelta
from decimal import Decimal as D, localcontext
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
import subprocess
from zoneinfo import ZoneInfo

from carrier_model import carrier
from economic_common import amount, timestamp
from shipper_model import shipper
from verify_economics import compare, examples, read_json


HERE = Path(__file__).resolve().parent
DATA = HERE.parent
STUDY = HERE / "historical"
LOCAL = DATA.parent / ".local/economics/historical"
CONFIG = STUDY / "config.json"
BRIDGE = STUDY / "market.mjs"
FIELDS = ("purchase", "sale", "diesel", "freight", "capacity")
DOCKS = ("reserved", "guaranteed")
SPLITS = ("2023", "2024", "2025+")
ZONE = ZoneInfo("America/Los_Angeles")
CURRENT = "decision/04_agent/market_as_of.csv"
CONFIG_HASH = "f8349a459de7d0c6bfc85c3bdf073cc1ab77fa75bcebb2487d07e5a998f77317"
BRIDGE_HASH = "6f5f4c632c564cd9566ab665ec0d0d490662ac852da757d330a5aa091b41ca6a"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(path):
    return sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()


def config(root=DATA):
    require(digest(CONFIG) == CONFIG_HASH and digest(BRIDGE) == BRIDGE_HASH, "study or bridge changed")
    cfg = read_json(CONFIG)
    for name, expected in cfg["inputsSha256LF"].items():
        path = root / name[5:] if name.startswith(("data/decision/", "data/scenarios/")) else DATA.parent / name
        require(digest(path) == expected, f"input hash changed: {name}")
    return cfg


def keyed(path, key):
    result = {}
    with path.open(encoding="utf-8-sig", newline="") as source:
        for row in csv.DictReader(source):
            value = row[key]
            require(value and value not in result, f"missing or duplicate {key} in {path.name}")
            result[value] = row
    return result


def split(day):
    year = date.fromisoformat(day).year
    require(year >= 2023, "outside study years")
    return str(year) if year < 2025 else "2025+"


def snapshots(root, dates):
    # Python supplies keys only. Never read prices from the index or fill absent data.
    output = subprocess.run(["node", str(BRIDGE), str(root)], input=json.dumps(dates),
                            text=True, encoding="utf-8", stdout=subprocess.PIPE, check=True)
    markets = json.loads(output.stdout)
    require([m["asOf"] for m in markets] == dates, "bridge keys changed")
    for m in markets:
        missing = {v["field"]: v for v in m["missing"]}
        require(len(missing) == len(m["missing"]) and set(missing) == set(FIELDS) - m.keys(), "missing flags")
        for key in FIELDS:
            item = m.get(key, missing.get(key))
            if "reportDate" in item:
                age = (date.fromisoformat(m["asOf"]) - date.fromisoformat(item["reportDate"])).days
                require(age == item["ageDays"] and age > 0, "report age")
                require((age > 7) == (item.get("reason") == "outside_window"), "window mismatch")
                if key == "purchase":
                    require(age == 1, "purchase is not previous day")
            else:
                require(item.get("reason") in ("no_snapshot", "not_reported"), "no date or reason")
            for field, value in item.items():
                if "Usd" in field or field.startswith("usd"):
                    amount(value)
    return markets


def market_panel(root, cfg):
    index = keyed(root / CURRENT, "as_of")
    purchases = [r["purchase_date"] for r in index.values()]
    require(all(purchases) and len(set(purchases)) == len(index), "duplicate or empty purchase date")
    demo = cfg["design"]["demo"]
    require(demo not in index, "old demo overlaps historical panel")
    markets = snapshots(root, [*sorted(index), demo])
    old = markets.pop()
    for m in markets:
        require(m["purchase"]["reportDate"] == index[m["asOf"]]["purchase_date"], "wrong purchase key")
    return markets, old


def available(m, overrides):
    """A delay can only withhold an observation, never select another date."""
    fields = {}
    reasons = [item["field"] + "." + item["reason"] for item in m["missing"]]
    for name in FIELDS:
        if name not in m:
            continue
        lag = overrides.get("allLag", 0)
        if name != "purchase":
            lag = overrides.get("weeklyLag", lag)
        if m[name]["ageDays"] <= lag:
            reasons.append(name + ".publication_delay")
        elif name == "sale" and overrides.get("expiredSale"):
            reasons.append("sale.expired_evidence")
        else:
            fields[name] = m[name]
    return fields, reasons


def at(day, hour, minute=0, offset=0):
    return datetime.combine(day + timedelta(days=offset), time(hour, minute), ZONE).isoformat()


def public_terms(template, day, static, cap):
    x = deepcopy(template)
    if not static:
        x.update(runId=f"SEA-YKM-LAX-{day:%Y%m%d}-SYN-4B", decisionAt=at(day, 8),
                 expiresAt=at(day, 8, 30), pickupAt=at(day, 13), deliveryAt=at(day, 13, offset=2),
                 settleAt=at(day, 17, offset=31), version=int(day.strftime("%Y%m%d")) * 10 + x["version"])
    if x["dock"] == "guaranteed" and cap is not None:
        x["waitCapUsd"] = cap
    return x


def private_input(template, x):
    result = deepcopy(template)
    if x["runId"] == template["runId"]:
        return result
    day = timestamp(x["decisionAt"]).astimezone(ZONE).date()
    result.update(runId=x["runId"], validFrom=at(day, 7), validUntil=at(day, 9),
                  source="01.5.4B synthetic " + result["owner"], version=int(day.strftime("%Y%m%d")))
    for option in result["options"]:
        option.update(observedAt=at(day, 7), expiresAt=x["expiresAt"], settleAt=x["settleAt"])
    return result


def shipper_input(x, template, purchase, sale, lock, *, static_v=None, B=None, U=None, K=None,
                  dockUnavailable=False, noAuthority=False, records=False):
    s = private_input(template, x)
    s.update(lock, unitPaidUsd=purchase)
    if s["lockedCartons"] < x["cartons"]:
        s["openUnitUsd"] = sale
    if static_v is not None:
        paid = amount(purchase) * x["cartons"]
        s["options"][0]["futureNetUsd"] = format(paid + amount(static_v), "f")
    else:
        s["options"] = []  # conditional assumption: no executable backup truck
    if B is not None:
        s["budgetUsd"] = B
    if U is not None:
        s["confirmLimitUsd"] = U
    if K is not None:
        s["docks"]["guaranteed"]["dockCostUsd"] = K
    if dockUnavailable:
        s["docks"]["guaranteed"]["ready"] = False
    if noAuthority:
        s["mayConfirm"] = None
    if records:
        s.update(options=None, budgetUsd=None, mayConfirm=None, confirmLimitUsd=None)
        s["checks"] = dict.fromkeys(s["checks"])
        s["docks"][x["dock"]]["ready"] = None
    return s


def carrier_input(x, template, low, *, floor=False, S=None, Vc=None, unavailable=False,
                  driverConflict=False, noAuthority=False, records=False, split=False):
    c = private_input(template, x)
    if floor:
        c.update(marketLowEnabled=True, marketLowUsd=low)
    if S is not None:
        for key in ("deltaUsd", "cycleUsd"):
            c["docks"]["guaranteed"][key] = format(amount(c["docks"]["reserved"][key]) - amount(S), "f")
    if Vc is not None:
        c["options"][0]["contributionUsd"] = Vc
    if unavailable:
        c["options"][0]["feasible"] = False
    if driverConflict:
        c["checks"]["driver"] = False
    if noAuthority:
        c["mayQuote"] = None
    if split or records:
        # Even on the two vehicle dates, full non-fuel rates cannot identify avoidable allocations.
        for dock in c["docks"].values():
            del dock["deltaUsd"], dock["cycleUsd"]
    if records:
        c.update(options=None, mayQuote=None, emptyFeasible=None)
        c["checks"] = dict.fromkeys(c["checks"])
        c["docks"][x["dock"]]["ready"] = None
    return c


def action(result):
    if result["enterprise"]["status"] not in ("point", "interval"):
        return "no_common_price" if result["enterprise"]["status"] == "none" else "unresolved"
    status = result["autonomous"]["status"]
    if status in ("point", "interval"):
        return "autonomous_exists"
    if status in ("none", "not_authorized"):
        return "approval_needed_throughout"
    return "unknown"


def classify(plans):
    states = [p["enterprise"]["status"] for p in plans]
    if "infeasible" in states:
        return "infeasible"
    if "unknown" in states or any(p[owner]["missing"] for p in plans for owner in ("shipper", "carrier")):
        return "missing"
    ok = tuple(s in ("point", "interval") for s in states)
    return {(False, False): "neither", (True, False): "reservedOnly",
            (False, True): "guaranteedOnly", (True, True): "both"}[ok]


def project(options, names):
    return {key: options[key] for key in names.split() if key in options}


def pair(m, name, options, sample, partial, static_v):
    terms, buyer, fleet = sample
    static = name.startswith("D0.")
    require(not static or not m["missing"], "D0 requires all five references")
    day = date.fromisoformat(m["asOf"])
    data, reasons = available(m, options)
    lock = options.get("lock", "none" if static else "partial")
    sales = {"none": {"lockedCartons": 0, "lockedNetUsd": "0"}, "partial": partial,
             "all": project(buyer, "lockedCartons lockedNetUsd")}[lock]
    buyer_changes = project(options, "B U K dockUnavailable noAuthority records")
    fleet_changes = project(options, "floor S Vc unavailable driverConflict noAuthority records split")
    plans = []
    for dock in DOCKS:
        x = public_terms(terms[dock], day, static, options.get("W"))
        s = shipper_input(x, buyer, data.get("purchase", {}).get("usdPerCarton"),
                          data.get("sale", {}).get("usdPerCarton"), sales,
                          static_v=static_v if static else None, **buyer_changes)
        c = carrier_input(x, fleet, data.get("freight", {}).get("lowUsd"), **fleet_changes)
        left, right = shipper(x, s), carrier(x, c)
        if static:
            require(left["amounts"]["V"] == amount(static_v), "D0 backup net profit drift")
        result = compare(left, right)
        for side in (left, right):
            require(side["payment"] == "disabled" and side["firstOffer"] is None, "unexpected action")
        plans.append(dict(shipper=left, carrier=right, action=action(result), **result))
    require(plans[0]["shipper"]["terms"]["runId"] == plans[1]["shipper"]["terms"]["runId"], "cross-run pair")
    return dict(synthetic=True, asOf=m["asOf"], scenario=name, runId=x["runId"],
                orderId=f"GALA-{day:%Y%m%d}-1000", split=split(m["asOf"]),
                capacity=data.get("capacity", {}).get("level", "missing"), unavailable=reasons,
                category=classify(plans), reserved=plans[0], guaranteed=plans[1])


def quantiles(values):
    ordered = sorted(D(v) for v in values if v is not None)
    q = []
    for step in (1, 2, 3):
        if not ordered:
            break
        i, rem = divmod((len(ordered) - 1) * step, 4)
        value = ordered[i] if not rem else ordered[i] + (ordered[i + 1] - ordered[i]) * rem / 4
        q.append(format(value, "f"))
    return {"n": len(ordered), "p25_50_75": q}


def counts(items):
    return dict(Counter(items))


def binding(plans, owner, layer):
    key = "autoCents" if layer == "auto" else "enterpriseCents"
    sets = [p[owner]["binding"][layer] for p in plans if p[owner][key] is not None]
    hits = counts(label for group in sets for label in group)
    n = len(sets)
    return dict(n=n, hitShares={k: f"{v}/{n}" for k, v in hits.items()},
                tieShare=f"{sum(len(group) > 1 for group in sets)}/{n}" if n else None)


def dock_stats(plans):
    reasons = counts(f"{owner}.{label}" for p in plans for owner in ("shipper", "carrier")
                     for label in p[owner]["missing"] + p[owner]["blocked"])
    stats = dict(blockers=reasons, actions=counts(p["action"] for p in plans))
    for owner in ("shipper", "carrier"):
        stats[owner] = {level: binding(plans, owner, level) for level in ("enterprise", "auto")}
    for layer in ("enterprise", "autonomous"):
        stats[layer] = dict(status=counts(p[layer]["status"] for p in plans),
                            gapCents=quantiles(p[layer]["gapCents"] for p in plans))
    return stats


def paired_stats(group):
    eligible = [p for p in group if p["category"] not in ("missing", "infeasible")]
    changes = [p["guaranteed"]["enterprise"]["gapCents"] - p["reserved"]["enterprise"]["gapCents"]
               for p in eligible]
    return dict(n=len(group), eligible=len(eligible), pairs=counts(p["category"] for p in group),
                wider=sum(d > 0 for d in changes), narrower=sum(d < 0 for d in changes),
                unchanged=sum(d == 0 for d in changes))


def by_split(items):
    yield "all", items
    for period in SPLITS:
        yield period, [v for v in items if v["split"] == period]


def scenario_stats(pairs):
    summary = {}
    for period, group in by_split(pairs):
        row = paired_stats(group)
        row["publicComplete"] = sum(not p["unavailable"] for p in group)
        row["unavailable"] = counts(reason for p in group for reason in p["unavailable"])
        for dock in DOCKS:
            row[dock] = dock_stats([p[dock] for p in group])
        strata = defaultdict(list)
        for p in group:
            strata[str(p["capacity"])].append(p)
        row["capacity"] = {k: paired_stats(v) for k, v in strata.items()}
        summary[period] = row
    return summary


def quality(markets, old):
    result = {"demo": old}
    for period, group in by_split([dict(m, split=split(m["asOf"])) for m in markets]):
        full = [m for m in group if not m["missing"]]
        result[period] = dict(n=len(group), complete=len(full), incomplete=len(group) - len(full),
                              missing=counts(r["field"] + "." + r["reason"] for m in group for r in m["missing"]),
                              capacityComplete=counts(str(m["capacity"]["level"]) for m in full))
    return result


def vehicle_diagnostics(root, markets, fixtures):
    """Separate 01 full-rate illustration for the original runs only. Never enters a floor."""
    index = {m["asOf"]: m for m in markets}
    for name in fixtures:
        folder = root / "scenarios" / name
        order = read_json(folder / "order.json")
        ops = read_json(folder / "carrier/operations.json")
        trip = ops["order"]
        when = timestamp(order["decisionAt"])
        day = order["asOf"]
        require(order["synthetic"] and ops["synthetic"] and ops["owner"] == "carrier"
                and ops["scenarioId"] == order["scenarioId"] == name
                and trip["runId"] == f"SEA-YKM-LAX-{day.replace('-', '')}-{name}"
                and when.astimezone(ZONE).date().isoformat() == day
                and timestamp(ops["validFrom"]) <= timestamp(ops["observedAt"]) <= when < timestamp(ops["validUntil"]),
                "wrong vehicle date or source")
        m = index[day]
        row = dict(synthetic=True, asOf=day, runId=trip["runId"], basis="01.full_rate_only")
        if "diesel" not in m or "freight" not in m:
            yield dict(row, status="missing")
            continue
        with localcontext() as ctx:
            ctx.prec = 64
            price = amount(m["diesel"]["usdPerUsGallon"])
            light, heavy = amount(trip["emptyMpg"]), amount(trip["loadedMpg"])
            reefer = amount(trip["reeferHours"]) * amount(trip["reeferUsGalPerHour"])
            rate = amount(trip["costExcludingFuelUsdPerMile"])
            require(light > 0 and heavy > 0, "missing efficiency")

            def leg(empty_miles, loaded_miles):
                gallons = empty_miles / light
                if loaded_miles:
                    gallons += loaded_miles / heavy + reefer
                return (empty_miles + loaded_miles) * rate + price * gallons

            empty = leg(amount(trip["directReturnMiles"]), D("0"))
            inbound = leg(amount(ops["vehicle"]["deadheadToPickupMiles"]), D(m["freight"]["miles"]))
            outbound = leg(amount(trip["positioningMiles"]), amount(trip["outboundMiles"]))
            yield dict(row, status="diagnostic", dieselUsd=price, emptyUsd=empty, inboundUsd=inbound,
                       outboundUsd=outbound, cycleUsd=outbound + inbound)


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), default=str)


def table(rows):
    output = StringIO()
    keys = list(dict.fromkeys(k for row in rows for k in row))
    writer = csv.DictWriter(output, keys, lineterminator="\n")
    writer.writeheader()
    for row in rows:
        writer.writerow({k: encode(v) if isinstance(v, (list, dict)) else v for k, v in row.items()})
    return output.getvalue()


def local_rows(pairs):
    for p in pairs:
        meta = {k: v for k, v in p.items() if k not in DOCKS}
        for dock in DOCKS:
            plan = p[dock]
            yield dict(meta, dock=dock, Zc=plan["enterprise"]["gapCents"], Zac=plan["autonomous"]["gapCents"],
                       enterprise=plan["enterprise"]["status"], autonomous=plan["autonomous"]["status"],
                       action=plan["action"], requiredApprovals=plan["requiredApprovals"],
                       shipper=plan["shipper"], carrier=plan["carrier"])


def pair_row(p):
    row = {k: v for k, v in p.items() if k not in DOCKS}
    for dock in DOCKS:
        for layer in ("enterprise", "autonomous"):
            row[dock + "_" + layer] = p[dock][layer]["status"]
            row[dock + "_" + layer + "GapCents"] = p[dock][layer]["gapCents"]
    return row


def decisions(root, cfg, markets, old):
    sample = examples()
    partial = read_json(HERE / "sensitivity/config.json")["partialSale"]
    require(read_json(root / "decision/02_operations/inputs.template.json")["status"] == "missing_enterprise_records"
            and read_json(root / "decision/03_authorization/rules.template.json")["status"] == "not_authorized",
            "enterprise evidence changed")
    vehicles = list(vehicle_diagnostics(root, markets, cfg["design"]["fuelOnly"]))
    totals = dict(quality=quality(markets, old), vehicleDiagnostics=counts(v["status"] for v in vehicles))
    pairs = []
    for name, options in cfg["scenarios"].items():
        group = [pair(m, name, options, sample, partial, cfg["design"]["staticVUsd"]) for m in markets
                 if not (name.startswith("D0.") and m["missing"])]
        totals[name] = scenario_stats(group)
        pairs.extend(group)
    keys = {tuple(p[k] for k in cfg["design"]["pairKey"]) for p in pairs}
    require(len(keys) == len(pairs), "duplicate order comparison")
    return totals, {"market.csv": table(markets), "vehicles.csv": table(vehicles),
                    "pairs.csv": table([pair_row(p) for p in pairs]), "plans.csv": table(list(local_rows(pairs)))}


def evaluate_later(root, cfg, markets):
    """Ex post only. Never calls a decision model, reselects terms or changes the panel."""
    policy = cfg["postOnly"]
    path = root / policy["source"]
    require(digest(path) == policy["sha256LF"], "post-only table changed")
    labels = keyed(path, policy["key"])
    sales = keyed(root / "decision/01_market/03_sale.csv", "report_date")
    purchase = {m["purchase"]["reportDate"]: m for m in markets}
    require(len(purchase) == len(markets), "ambiguous purchase date")
    for day, label in labels.items():
        later = label["later_market_date"]
        lag = (date.fromisoformat(later) - date.fromisoformat(day)).days
        lo, hi = policy["lagDays"]
        require(day in purchase and later > purchase[day]["asOf"] and lo <= lag <= hi
                and lag == int(label["lag_days"]) and later in sales
                and amount(label["later_sale_usd_per_carton"]) == amount(sales[later]["reference_usd"]),
                "invalid later observation")
    partial = read_json(HERE / "sensitivity/config.json")["partialSale"]
    lot = examples()[0]["reserved"]["cartons"]
    records = []
    for m in markets:
        if m["missing"]:
            continue
        day = m["purchase"]["reportDate"]
        label = labels.get(day)
        item = dict(synthetic=True, asOf=m["asOf"], split=split(m["asOf"]), purchaseDate=day, matched=bool(label))
        if label:
            diff = amount(label["later_sale_usd_per_carton"]) - amount(m["sale"]["usdPerCarton"])
            item.update(laterDate=label["later_market_date"], perCartonUsd=diff,
                        allOpenDeltaUsd=diff * lot, partialDeltaUsd=diff * (lot - partial["lockedCartons"]))
        records.append(item)
    summary = dict(labels=len(labels), sevenDaySalePairs=sum(
        (date.fromisoformat(day) - timedelta(days=7)).isoformat() in sales for day in sales))
    for period, group in by_split(records):
        matched = [r for r in group if r["matched"]]
        result = dict(complete=len(group), matched=len(matched), unmatched=len(group) - len(matched))
        for key in ("perCartonUsd", "allOpenDeltaUsd", "partialDeltaUsd"):
            values = [r[key] for r in matched]
            result[key] = dict(quantiles(values), below=sum(v < 0 for v in values), above=sum(v > 0 for v in values),
                               min=format(min(values), "f") if values else None,
                               max=format(max(values), "f") if values else None)
        summary[period] = result
    return summary, {"post.csv": table(records)}


def render(root=DATA, *, evaluate=False):
    cfg = config(root)
    markets, old = market_panel(root, cfg)
    if evaluate:
        stats, files = evaluate_later(root, cfg, markets)
    else:
        stats, files = decisions(root, cfg, markets, old)
    return dict(study=cfg["study"], synthetic=True, mode="post" if evaluate else "decision",
                configSha256LF=CONFIG_HASH, bridgeSha256LF=BRIDGE_HASH, scriptSha256LF=digest(Path(__file__)),
                outputs={name: sha256(body.encode()).hexdigest() for name, body in files.items()},
                results=stats), files


def run(*, evaluate=False, check=False, freeze=False):
    summary, files = render(evaluate=evaluate)
    path = STUDY / ("post-summary.json" if evaluate else "summary.json")
    if check or not freeze:
        require(read_json(path) == summary, f"{path.name} drift: inspect inputs, groups and hashes")
    if not check:
        LOCAL.mkdir(parents=True, exist_ok=True)
        for name, body in files.items():
            (LOCAL / name).write_text(body, encoding="utf-8", newline="\n")
        if freeze:
            # One aggregate per line keeps the committed report compact and diffable.
            results = summary["results"]
            header = encode({k: v for k, v in summary.items() if k != "results"})
            body = ",\n".join(f'  {encode(k)}: {encode(v)}' for k, v in results.items())
            path.write_text(header[:-1] + ',\n"results": {\n' + body + '\n}}\n', encoding="utf-8", newline="\n")
    print(summary["mode"], "checked" if check else "generated", {k: v.count("\n") - 1 for k, v in files.items()})
    print(encode(summary["results"]["all" if evaluate else "quality"]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evaluate", action="store_true", help="separate later-sale sensitivity only")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="verify frozen aggregate without local files or writes")
    mode.add_argument("--freeze", action="store_true", help="write the reviewed aggregate plus local CSVs")
    run(**vars(parser.parse_args()))
