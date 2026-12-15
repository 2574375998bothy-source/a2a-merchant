"""Validate the 01.5.3A offline mapping without loading any order or scenario data."""
import argparse
import csv
import json
import re
from collections import Counter
from graphlib import CycleError, TopologicalSorter
from pathlib import Path

HERE = Path(__file__).resolve().parent
DOCS = HERE.parents[1] / "docs/economics"

# Type signatures only. No executable pricing expressions or policy defaults.
SIGNATURES = {
    "lot_cost": "USD/lot USD/carton carton",
    "share": "pct carton carton",
    "complement": "pct pct",
    "lot_delta": "USD/lot USD/lot USD/lot",
    "empty_leg": "USD/trip mi USD/mi mi/USgal USD/USgal",
    "detour": "mi mi mi mi",
    "extra_fuel": "USD/event h USgal/h USD/USgal",
    "trip_delta": "USD/trip USD/trip USD/trip",
    "advantage": "USD/trip USD/trip USD/trip",
    "loaded_leg": "USD/trip mi mi USD/mi mi/USgal mi/USgal USD/USgal h USgal/h",
    "event_delta": "USD/event USD/event USD/event",
    "available": "carton carton carton carton",
    "open": "carton carton carton",
    "offer_total": "USD/order cent/order cent/order cent/order",
    "trip_sum": "USD/trip USD/trip USD/trip",
    "cycle": "USD/cycle USD/trip USD/trip",
    "negate": "USD/trip USD/trip",
    "best": "USD/trip USD/trip USD/trip USD/trip",
}
# Same-unit operands are not interchangeable. Keep direction and charge scope explicit.
OUTPUTS = {
    "S01.goods": "lot_cost S01.paid S02.bought",
    "S03.lockShare": "share S03.locked S02.request",
    "S04.openShare": "complement S03.lockShare",
    "S04.openNet": "lot_cost input.S.openPrice calc.S.open",
    "S17.exit": "lot_delta input.S.exitDue S01.refund",
    "C01.emptyCost": "empty_leg C01.direct C15.company C03.emptyMpg C03.netDiesel",
    "C02.detour": "detour C02.deadhead C02.routed C01.direct",
    "C04.extra": "extra_fuel input.C.extraHours input.C.gph C03.netDiesel",
    "C12.early": "trip_delta C12.nextNet input.C.repositionCost",
    "C13.opportunity": "advantage calc.C.best calc.C.emptyNet",
    "C15.outCost": "loaded_leg input.C.positioning input.C.outMiles C15.company "
                   "C03.emptyMpg C03.loadedMpg C03.netDiesel input.C.outHours input.C.gph",
    "C17.netLoss": "event_delta input.C.sunkCancel input.C.recovery",
    "calc.S.available": "available S02.stock S02.reserved S02.bad",
    "calc.S.open": "open S02.request S03.locked",
    "calc.S.max": "offer_total public.base public.assistFee public.waitCap",
    "calc.C.loaded": "loaded_leg C02.deadhead C02.routed C15.company "
                     "C03.emptyMpg C03.loadedMpg C03.netDiesel C04.hours input.C.gph",
    "calc.C.return": "trip_sum calc.C.loaded C22.deductions",
    "calc.C.incremental": "trip_delta calc.C.return C01.emptyCost",
    "calc.C.cycle": "cycle C15.outCost calc.C.return",
    "calc.C.emptyNet": "negate C01.emptyCost",
    "calc.C.best": "best calc.C.emptyNet C13.other C12.early",
}
NODE_UNITS = {
    "carton": "public.cartons",
    "degF": "public.temperature",
    "timestamp": "public.pickup public.deliveryAt public.expires",
    "min": "public.free public.step input.C.waitBound",
    "cent/step": "public.stepPrice",
    "identifier": "public.runId input.S.lot input.C.vehicle input.C.driver",
    "enum": "public.dock",
    "boolean": "public.assist",
    "cent/truck": "public.bid",
    "cent/order": "public.base public.assistFee public.waitCap public.maximum",
    "USD/carton": "input.S.openPrice",
    "USD/lot": "input.S.exitDue",
    "pct": "input.S.lossBound",
    "evidence": "input.S.options input.C.dispatch input.C.options",
    "location": "input.C.location",
    "lb": "input.C.gross",
    "mi": "input.C.positioning input.C.outMiles",
    "h": "input.C.outHours input.C.extraHours",
    "USgal/h": "input.C.gph",
    "USD/trip": "input.C.repositionCost",
    "USD/event": "input.C.sunkCancel input.C.recovery",
}
PUBLIC = {
    "public.cartons": "order.cartons",
    "public.temperature": "order.temperatureF",
    "public.pickup": "order.pickupAt",
    "public.free": "offer.freeMinutes",
    "public.step": "offer.stepMinutes",
    "public.stepPrice": "offer.stepCents",
    "public.deliveryAt": "order.deliveryAt",
    "public.runId": "order.runId",
    "public.dock": "terms.dock",
    "public.assist": "terms.driverAssist",
    "public.bid": "terms.bidCents",
    "public.base": "offer.baseCents",
    "public.assistFee": "offer.assistCents",
    "public.waitCap": "offer.waitCapCents",
    "public.maximum": "offer.maxCents",
    "public.expires": "task.expiresAt",
    "S10.pickup": "order.pickupAt",
    "S02.request": "order.cartons",
    "S21.required": "order.temperatureF",
}
MARKET = {
    "S01.wa": "market.purchase.usdPerCarton", "S04.la": "market.sale.usdPerCarton",
    "S19.level": "market.capacity.level", "C14.linehaul": "market.freight.referenceUsd",
    "C14.low": "market.freight.lowUsd", "C14.high": "market.freight.highUsd",
}


def require(ok, msg):
    if not ok:
        raise ValueError(msg)


def read(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        fields = reader.fieldnames or []
        require(len(fields) == len(set(fields)) > 0, f"bad header {path.name}")
        data = list(reader)
        require(all(None not in r and None not in r.values() for r in data), f"bad row {path.name}")
        return data


def read_maps():
    return read(HERE / "model-inputs.csv"), read(HERE / "model-nodes.csv")


def index(records, field):
    keyed = {r[field]: r for r in records}
    require(len(keyed) == len(records) and "" not in keyed, f"missing or duplicate {field}")
    return keyed


def state_action(state, applicable, evidence=""):
    """Test the evidence vocabulary only. No transaction authorization."""
    if state == "unknown":
        return "pause"
    require(evidence.strip(), "zero, absence and inapplicability need evidence")
    if state == "not_applicable":
        require(not applicable, "required item cannot be skipped")
        return "skip"
    require(applicable and state in {"zero", "absent"}, "invalid evidence state")
    return "use_zero" if state == "zero" else "remove_option"


def projection(rows, nodes, owner):
    require(owner in ("shipper", "carrier"), "invalid owner")
    return {r.get("parameter_id", r.get("node_id")): r for r in rows + nodes
            if r["owner"] in {owner, "public"}}


def validate_research(mapping):
    original = index(read(HERE / "parameters.csv"), "parameter_id")
    factors = index(read(DOCS / "decision-factors.csv"), "factor_id")
    sources = json.loads((HERE / "sources.json").read_text(encoding="utf-8"))
    rules = set(re.findall(r"^\| (X\d\d) \|", (DOCS / "double-counting.md").read_text(encoding="utf-8"), re.M))
    expected = {f"X{i:02d}" for i in range(1, 16)}
    require(rules == expected == {r["exclusion_group"] for r in mapping.values()}, "cost rule coverage")
    require(original.keys() == mapping.keys(), f"unmapped or invented IDs {original.keys() ^ mapping.keys()}")
    require({r["factor_id"] for r in mapping.values()} == factors.keys(), "factor coverage")
    for pid, r in mapping.items():
        o = original[pid]
        for k in ("factor_id", "owner", "source_class", "unit", "implementation_priority", "source_id",
                  "publication_date", "effective_date", "parameter_name_zh"):
            require(r[k] == o[k], f"{pid} mismatched {k}")
        factor = factors[r["factor_id"]]
        require(r["owner"] == factor["owner"] and r["implementation_priority"] ==
                factor["implementation_priority"] and pid.startswith(r["factor_id"]+"."), pid)
        require(o["rule"] == r["exclusion_group"] and r["required_when"] and r["missing_action"], pid)
        source = sources[r["source_id"]]
        grade = r["source_class"]
        require(source["source_class"] == grade, pid + " evidence")
        if grade in ("D", "E"):
            require(all(o[k] == "null" for k in ("minimum", "lower_reference", "central_reference",
                                                 "upper_reference", "maximum")), pid + " private default")
        if grade == "D":
            kind = "derived" if pid in OUTPUTS else "policy" if r["source_id"] == "policy" else "fact"
            require(r["d_kind"] == kind, pid + " D subtype")
            if kind == "policy":
                require(r["model_role"] in ("preference", "hard_policy", "service_term"), pid)
                require((r["model_role"] == "preference") == (pid == "S13.target"), pid + " preference")
            continue
        require(r["d_kind"] == "-" and not r["operation"] and not r["derived_from"], pid)
        if grade == "A":
            require(pid in MARKET and r["binding"] == MARKET[pid] and r["use_mode"] == "as_of", pid)
        elif grade in ("B", "C"):
            require(r["binding"] == "reference." + r["source_id"], pid)
            require(r["use_mode"] == ("compare" if grade == "B" else "stress_only"), pid)
            if grade == "B":
                require(r["conversion"].strip() not in ("", "-") and
                        r["publication_date"] == (source["publication_date"] or "null"), pid + " conversion")
        else:
            require(grade == "E" and r["use_mode"] == "blocked" and r["binding"] == "unavailable", pid)
        require(r["visibility"] == ("private" if grade == "E" else "reference"), pid + " exposure")


def validate(rows, nodes):
    data = index(rows, "parameter_id")
    extra = index(nodes, "node_id")
    validate_research(data)
    units = {node: unit for unit, keys in NODE_UNITS.items() for node in keys.split()}
    require(set(extra) == set(units) | {k for k in OUTPUTS if k.startswith("calc.")}, "supplemental IDs")
    all_nodes = {**data, **extra}
    graph = {}
    private_sources = set()
    fuel = {"C03.emptyMpg": "operations.order.emptyMpg", "C03.loadedMpg": "operations.order.loadedMpg",
            "C03.netDiesel": "gap.fleetFuelPrice", "input.C.gph": "operations.order.reeferUsGalPerHour"}
    for key, r in all_nodes.items():
        owner, mode = r["owner"], r["use_mode"]
        require(r["model_role"] and r["rationale"].strip(), key + " explanation")
        if key in extra:
            side = "public" if key.startswith("public.") else ("shipper" if key.split(".")[1] == "S" else "carrier")
            require(owner == side, key + " owner")
            if key in units:
                require(units[key] == r["unit"], key + " support unit")
        if key in PUBLIC:
            gate = "published_term"
            require(r["visibility"] == "public" and r["binding"] == PUBLIC[key] and mode == "shared", key)
        elif key in OUTPUTS:
            gate = "calculation"
            require(r["binding"] == "computed" and mode == "derive" and r["visibility"] == "private", key)
        elif r.get("source_class", "D") == "D":
            require(owner in ("shipper", "carrier") and r["visibility"] == "private", key)
            require(mode in ("base", "conditional", "guard", "optional", "post_event", "deferred"), key)
            require(re.fullmatch(owner + r"\.(operations|authorization|gap)(\.[A-Za-z][A-Za-z0-9]*)+",
                                 r["binding"]), key + " private path")
            require(r["binding"] not in private_sources, key + " duplicate private source")
            private_sources.add(r["binding"])
            if r.get("d_kind") == "policy":
                gate = "policy_record"
                require(".operations." not in r["binding"], key)
            else:
                require(".authorization." not in r["binding"], key)
                gate = "event_only" if mode == "post_event" else "operating_record"
            if key in fuel:
                require(r["binding"] == "carrier." + fuel[key] and mode == "base", key + " fleet declaration")
                gate = "carrier_declared_fuel"
        else:
            gate = {"A": "verified_as_of", "B": "conversion_only",
                    "C": "isolated_stress", "E": "no_baseline"}[r["source_class"]]
        require(r["evidence_gate"] == gate, key + " evidence boundary")
        deps = r["derived_from"].split()
        graph[key] = deps
        require(len(deps) == len(set(deps)), key + " repeated input")
        require(bool(deps) == bool(r["operation"]) == (key in OUTPUTS), key + " raw and derived conflict")
        for dep in deps:
            require(dep in all_nodes, key + " unresolved " + dep)
            upstream = all_nodes[dep]
            require(upstream["owner"] in {owner, "public"}, key + " private boundary " + dep)
            require(upstream["use_mode"] in {"base", "conditional", "shared", "derive"}, key + " unsafe " + dep)
    try:
        list(TopologicalSorter(graph).static_order())
    except CycleError as exc:
        raise ValueError(f"cyclic inputs: {exc.args[1]}") from exc
    for key, contract in OUTPUTS.items():
        op = all_nodes[key]["operation"]
        shape = [all_nodes[x]["unit"] for x in [key] + graph[key]]
        require(op in SIGNATURES and shape == SIGNATURES[op].split(), key + " unit mismatch")
        require([op] + graph[key] == contract.split(), key + " incorrect component or direction")
    for side in ("shipper", "carrier"):
        view = projection(rows, nodes, side)
        require(all(set(graph[k]) <= view.keys() for k in view), side + " incomplete projection")
    for key in ("C09.work", "C09.quoteAssist", "C09.cost", "S09.avoided", "S09.dock"):
        require(data[key]["use_mode"] == "conditional", key + " conditional service")
    require(data["S08.handling"]["use_mode"] == "base", "handling must have one covered total")
    require(data["S22.mayPay"]["use_mode"] == "guard" and data["C08.wait"]["use_mode"] == "post_event",
            "payment / actual waiting time boundary")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", required=True, help="read-only mapping validation")
    parser.parse_args()
    rows, nodes = read_maps()
    validate(rows, nodes)
    print("Checked", len(rows), "parameters,", len(nodes), "support nodes,", len(OUTPUTS), "outputs")
    for field in ("implementation_priority", "source_class", "d_kind", "use_mode"):
        print(field, dict(Counter(r[field] for r in rows)))
    for owner in ("shipper", "carrier"):
        view = projection(rows, nodes, owner)
        print(owner, "base", " ".join(k for k, v in view.items() if v["use_mode"] == "base"))
    print("All 15 cost groups, typed acyclic dependencies and both private projections verified.")


if __name__ == "__main__":
    main()
