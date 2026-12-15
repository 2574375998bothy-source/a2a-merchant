"""01.5.4A. Replay synthetic single-side models locally. Never propose a price."""
import argparse
from collections import Counter
from copy import deepcopy
import csv
from decimal import Decimal, localcontext
from hashlib import sha256
from io import StringIO
from itertools import product
import json
from pathlib import Path

from carrier_model import carrier
from economic_common import amount
from shipper_model import shipper
from verify_economics import compare, examples, read_json


HERE = Path(__file__).resolve().parent
CONFIG = HERE / "sensitivity/config.json"
SUMMARY = HERE / "sensitivity/summary.json"
LOCAL = HERE.parents[1] / ".local/economics/sensitivity"
LAYERS = ("enterprise", "autonomous")
INPUTS = ("synthetic/terms.json", "synthetic/shipper.json", "synthetic/carrier.json",
          "shipper_model.py", "carrier_model.py", "economic_common.py", "verify_economics.py")


def digest(path):
    return sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()


def load_config():
    cfg = read_json(CONFIG)
    if cfg["study"] != "01.5.4A" or cfg["synthetic"] is not True or set(cfg["sha256LF"]) != set(INPUTS):
        raise ValueError("unexpected study or input manifest")
    for name in INPUTS:
        if digest(HERE / name) != cfg["sha256LF"][name]:
            raise ValueError(f"frozen input changed: {name}")
    return cfg


def experiments(cfg):
    """Each assignment starts at the fixed guaranteed example unless explicitly reserved."""
    for group, cases in cfg["cases"].items():
        for label, changes in cases.items():
            yield group, label, changes
    for axis, values in cfg["single"].items():
        for value in values:
            yield axis, str(value), {axis: value}
    axes = dict(cfg["single"], K=cfg["gridUsd"], S=cfg["gridUsd"],
                quote=[*cfg["discountsUsd"], "missing", "manual", "unknown"])
    for group, (row, col) in cfg["grids"].items():
        for a, b in product(axes[row], axes[col]):
            yield group, f"{a}/{b}", {row: a, col: b}


def change_option(opt, state, terms):
    if state == "infeasible":
        opt["feasible"] = False
    elif state == "expired":
        opt["expiresAt"] = terms["decisionAt"]
    elif state == "future":
        opt["observedAt"] = terms["expiresAt"]
    elif state == "unknown":
        opt["comparable"] = None
    else:
        raise ValueError(state)


def inputs(sample, cfg, changes):
    """Translate interventions into evidence fields, never infer a bid from either side."""
    dock = changes.get("dock", "guaranteed")
    terms, buyer, fleet = sample
    x, s, c = deepcopy((terms[dock], buyer, fleet))
    sd, cd = s["docks"][dock], c["docks"][dock]
    fields = {
        "F": (x, "baseUsd"), "W": (x, "waitCapUsd"), "A": (x, "assistUsd"),
        "K": (sd, "dockCostUsd"), "R": (s, "lockedNetUsd"), "H": (s, "handlingUsd"),
        "L": (s, "profitUsd"), "B": (s, "budgetUsd"), "U": (s, "confirmLimitUsd"),
        "unitPaidUsd": (s, "unitPaidUsd"), "mayConfirm": (s, "mayConfirm"),
        "Vc": (c["options"][0], "contributionUsd"), "O": (c, "outboundNetUsd"),
        "I": (c, "incrementUsd"), "T": (c, "cycleProfitUsd"), "mayQuote": (c, "mayQuote"),
        "assistCostUsd": (c, "assistCostUsd"), "deductionsUsd": (c, "deductionsUsd"),
        "emptyFeasible": (c, "emptyFeasible"), "inactiveFloorUsd": (c, "hardFloorUsd"),
        "inventory": (s["checks"], "inventory"), "driver": (c["checks"], "driver"),
        "coverage": (c["checks"], "coverage"),
    }
    for key, value in changes.items():
        if key in fields:
            dest, name = fields[key]
            dest[name] = value
        elif key in ("hardFloorUsd", "marketLowUsd"):
            c[key[:-3] + "Enabled"] = True
            c[key] = value
        elif key == "quote":
            if value in ("manual", "unknown"):
                c["mayQuote"] = False if value == "manual" else None
            elif value != "off":
                c.update(discountEnabled=True, referenceUsd=cfg["referenceUsd"])
                cd["discountUsd"] = None if value == "missing" else cfg["discountsUsd"][value]
        elif key == "openUnitUsd":
            if "R" in changes:
                raise ValueError("cannot overlay open sales on fully locked revenue")
            s.update(cfg["partialSale"], openUnitUsd=value)
        elif key == "backup":
            change_option(s["options"][0], value, x)
        elif key == "load":
            change_option(c["options"][0], value, x)
        elif key == "expired":
            if value == "terms":
                x["expiresAt"] = x["decisionAt"]
            elif value == "carrier":
                c["validUntil"] = x["decisionAt"]
            else:
                raise ValueError(value)
        elif key == "softProfit" and value is True:
            s["profitMode"] = "soft"
        elif key == "noAssist" and value is True:
            x["driverAssist"] = False
            del x["assistUsd"], c["assistCostUsd"], c["checks"]["assist"], s["checks"]["assist"]
        elif key == "paymentLimitUsd":
            # S22.auto is external payment metadata, outside the confirmation model's schema.
            amount(value)
        elif key not in ("dock", "S", "V", "includeLabor"):
            raise ValueError(f"unmapped intervention: {key}")

    if "V" in changes:
        paid = amount(s["unitPaidUsd"]) * x["cartons"]
        value = changes["V"]
        s["options"][0]["futureNetUsd"] = None if value is None else format(paid + amount(value, signed=True), "f")
    if "S" in changes:
        saving = changes["S"]
        for key in ("deltaUsd", "cycleUsd"):
            original = amount(c["docks"]["reserved"][key])
            cd[key] = None if saving is None else format(original - amount(saving), "f")
    if changes.get("includeLabor"):
        labor = amount(c.pop("assistCostUsd"))
        c["assistAccounting"] = "in_costs"
        for key in ("deltaUsd", "cycleUsd"):
            cd[key] = str(amount(cd[key]) + labor)
    return x, s, c


# The model reports cumulative binding sets. Only compare constraints active at this layer.
POLICY = {"budget", "nonnegative", "hardFloor", "marketLow"}
AUTH = {"confirmation", "discount"}
AUTH_FIELDS = {"mayConfirm", "confirmLimitUsd", "mayQuote", "discountEnabled",
               "referenceUsd", "discountUsd"}


def headroom(side):
    limits = side["constraints"]
    result = {}
    for layer, excluded in (("economic", POLICY | AUTH), ("enterprise", AUTH), ("auto", set())):
        binding = side["binding"].get(layer, [])
        if not binding or side[layer + "Cents"] is None:
            result[layer] = None
            continue
        active = limits[binding[0]]
        distances = {k: abs(v - active) for k, v in limits.items() if k not in excluded and k not in binding}
        step = min(distances.values(), default=None)
        result[layer] = dict(nextDistinctUsd=step, nextConstraints=[k for k in distances if distances[k] == step],
                             runnerUpUsd=Decimal("0") if len(binding) > 1 else step)
    return result


def evaluate(terms, buyer, fleet):
    left = shipper(terms, buyer)
    right = carrier(terms, fleet)
    sides = {"shipper": left, "carrier": right}
    manual = []
    reasons = {key: {} for key in LAYERS}
    for owner, side in sides.items():
        side["evidenceComplete"] = not side["missing"]
        side["headroom"] = headroom(side)
        if side["actionPermission"] is False:
            manual.append("mayConfirm" if owner == "shipper" else "mayQuote")
        for layer, key in (("enterprise", "enterpriseCents"), ("autonomous", "autoCents")):
            if side[key] is not None:
                continue
            reasons[layer][owner] = side["blocked"] + [
                k for k in side["missing"] if layer == "autonomous" or k not in AUTH_FIELDS]
            if layer == "autonomous" and side["actionPermission"] is False:
                reasons[layer][owner].append("not_authorized")
    result = compare(left, right)
    for layer in LAYERS:
        result[layer]["reasons"] = reasons[layer]
    return dict(**sides, **result, manualActions=manual)


def trial(sample, cfg, changes):
    with localcontext() as ctx:
        ctx.prec = 64
        x, s, c = inputs(sample, cfg, changes)
        result = evaluate(x, s, c)
        if "paymentLimitUsd" in changes:
            result["externalPayment"] = dict(automaticLimitUsd=changes["paymentLimitUsd"], mayAutoPay=False)
        return result


def transfer(sample, changes, row):
    """Reconcile guaranteed direct cash before waiting. No waiting receipt is assumed."""
    s, c = (row[owner]["amounts"] for owner in ("shipper", "carrier"))
    labor = amount(changes.get("assistCostUsd", sample[2]["assistCostUsd"]))
    # Reconstruct receipts from the carrier's own contribution, including when labor moved into delta.
    received = c["contribution"] + c["delta"] + c["separateLabor"]
    return dict(servicePriceUsd=s["A"], serviceCostUsd=labor, spendUsd=s["spendRange"][0],
                receivedUsd=received, netAfterLaborUsd=received - labor,
                contributionUsd=c["contribution"], cycleProfitUsd=c["cycleProfit"])


def rows(cfg):
    sample = examples()
    for group, label, changes in experiments(cfg):
        row = trial(sample, cfg, changes)
        if group == "transfer":
            row["transfer"] = transfer(sample, changes, row)
        yield dict(group=group, case=label, changes=changes, **row)


def validate(row):
    """Independent checks after comparison only. No expected value feeds a model."""
    firm, auto = (row[k] for k in LAYERS)
    context = f"{row['group']}/{row['case']}"
    for owner, field in (("shipper", "upperCents"), ("carrier", "lowerCents")):
        side = row[owner]
        if side["firstOffer"] is not None or side["payment"] != "disabled":
            raise AssertionError(f"{context}: unexpected offer or payment")
        if side["feasibility"] != "feasible" and any(row[k]["gapCents"] is not None for k in LAYERS):
            raise AssertionError(f"{context}: unusable terms priced")
        if auto[field] is not None:
            if (firm[field] is None or (owner == "shipper" and auto[field] > firm[field])
                    or (owner == "carrier" and auto[field] < firm[field])):
                raise AssertionError(f"{context}: autonomous bound escaped enterprise")
    if row["group"] == "K-S":
        expected = (amount(row["changes"]["S"]) - amount(row["changes"]["K"])) * 100
        if firm["gapCents"] != expected:
            raise AssertionError(f"{context}: expected Z={expected}, found {firm['gapCents']}")
    if row["group"] == "transfer":
        t = row["transfer"]
        if t["spendUsd"] != t["receivedUsd"] or t["servicePriceUsd"] != row["carrier"]["amounts"]["A"]:
            raise AssertionError(f"{context}: direct transfer mismatch")


def encode(item, **kwargs):
    return json.dumps(item, ensure_ascii=False, sort_keys=True, default=lambda d: format(d, "f"), **kwargs)


def matrix(records, axes):
    """Cell: enterprise cents, autonomous cents, then both statuses. Blank = unknown."""
    a, b = axes
    cells = {}
    for rec in records:
        bands = [rec[key] for key in LAYERS]
        cents = ["" if band["gapCents"] is None else str(band["gapCents"]) for band in bands]
        cells[rec["changes"][a], rec["changes"][b]] = "|".join(cents + [band["status"] for band in bands])
    out = StringIO()
    writer = csv.writer(out, lineterminator="\n")
    columns = list(dict.fromkeys(j for _, j in cells))
    writer.writerow([f"{a}/{b}", *columns])
    for i in dict.fromkeys(i for i, _ in cells):
        writer.writerow([i, *(cells[i, j] for j in columns)])
    return out.getvalue()


def render(cfg):
    records = list(rows(cfg))
    for row in records:
        validate(row)
    files = {"rows.jsonl": "".join(encode(r, separators=(",", ":")) + "\n" for r in records)}
    groups = {"all": records}
    for group, axes in cfg["grids"].items():
        groups[group] = [r for r in records if r["group"] == group]
        files[group + ".csv"] = matrix(groups[group], axes)
    counts = {name: {k: Counter(r[k]["status"] for r in group) for k in LAYERS}
              for name, group in groups.items()}
    summary = dict(study=cfg["study"], synthetic=True, configSha256LF=digest(CONFIG),
                   count=len(records), counts=counts,
                   outputSha256LF={name: sha256(body.encode()).hexdigest() for name, body in files.items()})
    return files, summary


def run(*, check=False, freeze=False):
    cfg = load_config()
    files, summary = render(cfg)
    if (check or not freeze) and read_json(SUMMARY) != summary:
        raise ValueError("frozen study differs: inspect configuration, counts and output hashes")
    if not check:
        LOCAL.mkdir(parents=True, exist_ok=True)
        for name, body in files.items():
            (LOCAL / name).write_text(body, encoding="utf-8", newline="\n")
        if freeze:
            SUMMARY.write_text(encode(summary, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(encode(dict(study=cfg["study"], count=summary["count"], counts=summary["counts"])))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="replay and compare in memory without writing")
    mode.add_argument("--freeze", action="store_true", help="explicitly regenerate the reviewed aggregate")
    run(**vars(parser.parse_args()))
