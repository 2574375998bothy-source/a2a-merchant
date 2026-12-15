"""The only comparison tool. Results are private offline diagnostics, never agent inputs."""
import argparse
from copy import deepcopy
from decimal import Decimal
import json
from pathlib import Path

from carrier_model import carrier
from shipper_model import shipper

ROOT = Path(__file__).resolve().parent / "synthetic"


def _unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate JSON key: {key}")
        result[key] = value
    return result


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=_unique)


def examples():
    source = read_json(ROOT / "terms.json")
    terms = {}
    for dock, case in source["cases"].items():
        if set(source["common"]).intersection(case) or "dock" in case or "dock" in source["common"]:
            raise ValueError("ambiguous quote terms")
        terms[dock] = dict(source["common"], **case, dock=dock)
    return terms, read_json(ROOT / "shipper.json"), read_json(ROOT / "carrier.json")


def compare(buyer, fleet):
    if buyer["owner"] != "shipper" or fleet["owner"] != "carrier" or buyer["terms"] != fleet["terms"]:
        raise ValueError("comparison requires the same term version and opposite sides")

    def band(key):
        upper, lower = buyer[key], fleet[key]
        gap = None
        if "infeasible" in (buyer["feasibility"], fleet["feasibility"]):
            status = "infeasible"
        elif key == "autoCents" and any(r["actionPermission"] is False for r in (buyer, fleet)):
            status = "not_authorized"
        elif upper is None or lower is None:
            status = "unknown"
        else:
            gap = upper - lower
            status = "none" if gap < 0 else "point" if gap == 0 else "interval"
        return dict(upperCents=upper, lowerCents=lower, gapCents=gap, status=status)

    enterprise = band("enterpriseCents")
    approvals = []
    if enterprise["status"] in {"point", "interval"}:
        # These owners must review every price in the joint enterprise band.
        for result, opposite, buyer_side in ((buyer, fleet, True), (fleet, buyer, False)):
            auto, other = result["autoCents"], opposite["enterpriseCents"]
            if result["actionPermission"] is False or (
                    auto is not None and (auto < other if buyer_side else auto > other)):
                approvals.append(result["owner"])
    return dict(enterprise=enterprise, autonomous=band("autoCents"), requiredApprovals=approvals)


# Independent expected cents: buyer, carrier, gap, buyer autonomous, carrier autonomous.
EXPECTED = {
    "reserved": (242500, 245000, -2500, 232500, 245000),
    "guaranteed": (242000, 240000, 2000, 235000, 240000),
    "K=50": (240000, 240000, 0, 235000, 240000),
    "K=50.01": (239999, 240000, -1, 235000, 240000),
    "Vc=1400": (242000, 245000, -3000, 235000, 245000),
    "U=2600": (242000, 240000, 2000, 242000, 240000),
}


def verify(details):
    terms, buyer, fleet = examples()
    for name, expected in EXPECTED.items():
        x = terms["reserved" if name == "reserved" else "guaranteed"]
        s, c = deepcopy(buyer), deepcopy(fleet)
        if name.startswith("K="):
            s["docks"]["guaranteed"]["dockCostUsd"] = name[2:]
        elif name == "Vc=1400":
            c["options"][0]["contributionUsd"] = "1400"
        elif name == "U=2600":
            s["confirmLimitUsd"] = "2600"
        left, right = shipper(x, s), carrier(x, c)
        result = compare(left, right)
        firm, auto = result["enterprise"], result["autonomous"]
        actual = (firm["upperCents"], firm["lowerCents"], firm["gapCents"],
                  auto["upperCents"], auto["lowerCents"])
        if actual != expected:
            raise AssertionError(f"{name} cents: expected {expected}, found {actual}")
        print(f"{name:12} cents {actual}  {firm['status']} / auto {auto['status']}")
        if details:
            print(json.dumps(dict(shipper=left, carrier=right, comparison=result), indent=2,
                             default=lambda n: format(n, "f") if isinstance(n, Decimal) else str(n)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true", help="check six fixed synthetic examples")
    mode.add_argument("--details", action="store_true", help="also print both private ledgers locally")
    verify(parser.parse_args().details)
