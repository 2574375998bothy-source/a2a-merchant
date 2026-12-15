"""Offline carrier ledger. Direct USD only. No access to buyer inputs."""
from economic_common import ZERO, amount, best_option, decide, evaluate, flag, missing

SOURCES = {
    "incremental": ["C19.increment", "C13.opportunity", "deltaUsd", "G"],
    "cycle": ["C19.cycle", "C15.outbound", "cycleUsd", "G"],
    "nonnegative": ["baseUsd"],
    "hardFloor": ["hardFloorUsd"],
    "marketLow": ["C14.low", "marketLowEnabled"],
    "discount": ["C20.reference", "C20.discount"],
}

TOTALS = "deltaUsd cycleUsd"
PARTS = "avoidableEmptyUsd avoidableLoadedUsd allocatedOnlyUsd outboundCostUsd"


def carrier(terms, private):
    return evaluate(terms, private, "carrier",
                    "emptyFeasible outboundNetUsd incrementUsd cycleProfitUsd assistAccounting "
                    "assistCostUsd deductionsUsd hardFloorEnabled hardFloorUsd marketLowEnabled "
                    "marketLowUsd discountEnabled referenceUsd mayQuote",
                    "waitBurdenUsd discountUsd " + TOTALS + " " + PARTS,
                    "vehicle driver payload schedule temperature", _calculate)


def _costs(r, dock):
    # A synthetic hand calculation can supply the verified pair instead of a ledger.
    totals = any(k in dock for k in TOTALS.split())
    if totals and any(k in dock for k in PARTS.split()):
        raise ValueError("cost totals and components cannot coexist")
    if missing(r, dock, TOTALS if totals else PARTS):
        return
    m = r["amounts"]
    if totals:
        m.update(costBasis="verified_totals", delta=amount(dock["deltaUsd"], signed=True),
                 C=amount(dock["cycleUsd"]))
    else:
        empty, loaded, allocated, outbound = (amount(dock[k]) for k in PARTS.split())
        m.update(costBasis="split", avoidableEmpty=empty, avoidableLoaded=loaded,
                 allocatedOnly=allocated, outboundCost=outbound,
                 delta=loaded - empty, C=outbound + loaded + allocated)
    if m["delta"] > m["C"]:
        raise ValueError("increment exceeds complete cycle under nonnegative cost allocations")
    # The following memo is already covered in loaded cost, not customer compensation.
    burden = dock.get("waitBurdenUsd")
    m["waitBurdenIncluded"] = amount(burden) if burden is not None else None
    if burden is not None and m["waitBurdenIncluded"] > m.get("avoidableLoaded", m["C"]):
        raise ValueError("waiting burden exceeds covered cost")


def _calculate(r, x, data, dock):
    if not flag(data.get("emptyFeasible")):
        r["missing"].append("feasibleEmptyBaseline")
        if data.get("emptyFeasible") is False:
            r["excluded"]["direct-empty"] = "infeasible"
        return
    _costs(r, dock)
    missing(r, data, "outboundNetUsd incrementUsd cycleProfitUsd deductionsUsd")
    separate = ZERO
    if x["driverAssist"]:
        mode = data.get("assistAccounting")
        if mode == "net":
            if not missing(r, data, "assistCostUsd"):
                separate = amount(data["assistCostUsd"])
        elif mode == "in_costs":
            if "assistCostUsd" in data:
                raise ValueError("labor already included in both cost ledgers")
        elif mode is None:
            r["missing"].append("assistAccounting")
        else:
            raise ValueError("unknown labor coverage")
    if r["missing"]:
        return

    m = r["amounts"]
    deductions = amount(data["deductionsUsd"])
    guaranteed = m["A"] - separate - deductions
    outbound = amount(data["outboundNetUsd"])
    increment = amount(data["incrementUsd"])
    target = amount(data["cycleProfitUsd"])
    vc, complete = best_option(r, data.get("options"), x, "contributionUsd", baseline=ZERO)
    m.update(G=guaranteed, separateLabor=separate, deductions=deductions, O=outbound,
             I=increment, T=target, Vc=vc if complete else None, contributionDrivers=[
                 k for k, v in (("I", increment), ("Vc", vc)) if v == max(increment, vc)])
    if not complete:
        m["bestVerifiedContribution"] = vc
    if m["F"] is not None:
        m.update(contribution=m["F"] + guaranteed - m["delta"],
                 cycleProfit=m["F"] + guaranteed + outbound - m["C"])
    economic = {"incremental": m["delta"] + max(increment, vc) - guaranteed,
                "cycle": m["C"] + target - outbound - guaranteed}
    hard, automatic = {"nonnegative": ZERO}, {}
    policies = True
    for key in ("hardFloor", "marketLow"):
        enabled = flag(data.get(key + "Enabled"))
        if enabled is None:
            r["missing"].append(key + "Enabled")
            policies = False
        elif enabled:
            if missing(r, data, key + "Usd"):
                policies = False
            else:
                hard[key] = amount(data[key + "Usd"])

    authority = flag(data.get("mayQuote"))
    if authority is None:
        r["missing"].append("mayQuote")
    elif authority:
        discount = flag(data.get("discountEnabled"))
        if discount is None:
            r["missing"].append("discountEnabled")
            authority = None
        elif discount:
            no_reference = missing(r, data, "referenceUsd")
            no_discount = missing(r, dock, "discountUsd")
            if no_reference or no_discount:
                authority = None
            else:
                automatic["discount"] = amount(data["referenceUsd"]) - amount(dock["discountUsd"])
    decide(r, economic, hard, automatic, complete=complete, policies=policies, authority=authority, sources=SOURCES)
