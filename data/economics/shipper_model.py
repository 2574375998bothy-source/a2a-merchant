"""Offline shipper ledger. Inputs belong to the shipper or the shared quote."""
from economic_common import ZERO, amount, best_option, decide, evaluate, flag, missing


SOURCES = {
    "profit": ["S13.minProfit"],
    "alternative": ["input.S.options", "S01.goods"],
    "budget": ["S14.budget"],
    "confirmation": ["confirmLimitUsd"],
}


def shipper(terms, private):
    return evaluate(terms, private, "shipper",
                    "lockedCartons lockedNetUsd openUnitUsd unitPaidUsd handlingUsd profitMode "
                    "profitUsd budgetUsd mayConfirm confirmLimitUsd",
                    "dockCostUsd", "inventory temperature deadline", _calculate)


def _calculate(r, x, data, dock):
    cartons = x["cartons"]
    locked = data.get("lockedCartons")
    if locked is not None:
        if type(locked) is not int:
            raise ValueError("locked cartons must be an integer")
        if not 0 <= locked <= cartons:
            r["blocked"].append("quantity")
            r.update(feasibility="infeasible", authorization="forbidden", public={})
            return
    missing(r, data, "lockedCartons unitPaidUsd handlingUsd")
    missing(r, dock, "dockCostUsd")
    if locked:
        missing(r, data, "lockedNetUsd")
    elif locked == 0 and data.get("lockedNetUsd") is not None and amount(data["lockedNetUsd"]) != 0:
        raise ValueError("no locked cartons for this revenue")
    if locked is not None and locked < cartons:
        missing(r, data, "openUnitUsd")
    if r["missing"]:
        return

    open_count = cartons - locked
    fixed = amount(data["lockedNetUsd"]) if locked else ZERO
    open_net = amount(data["openUnitUsd"]) * open_count if open_count else ZERO
    revenue = fixed + open_net
    paid = amount(data["unitPaidUsd"]) * cartons
    other = amount(data["handlingUsd"])
    internal = amount(dock["dockCostUsd"])
    margin = revenue - paid - other - internal
    m = r["amounts"]
    extras = m["A"] + m["W"]
    m.update(lockedNet=fixed, openCartons=open_count, openNet=open_net, R=revenue, P=paid,
             H=other, K=internal, M=margin, L=None, V=None, B=None, U=None)
    if m["F"] is not None:
        m["profitAtCap"] = margin - m["maximum"]

    # Alternatives are quoted before the common sunk purchase. Subtract it once on both paths.
    future, verified = best_option(r, data.get("options"), x, "futureNetUsd")
    complete = verified
    economic, hard, auto = {}, {}, {}
    mode = data.get("profitMode")
    if mode is None:
        r["missing"].append("profitMode")
        complete = False
    elif mode == "soft":
        if data.get("profitUsd") is not None:
            m["preference"] = amount(data["profitUsd"])
    elif mode == "hard":
        if missing(r, data, "profitUsd"):
            complete = False
        else:
            m["L"] = amount(data["profitUsd"])
            m["profitFreight"] = margin - m["L"]
            economic["profit"] = m["profitFreight"] - extras
    else:
        raise ValueError("unknown profit policy")
    if future is not None:
        best_profit = future - paid
        if verified:
            m["V"] = best_profit
        else:
            m["bestVerifiedProfit"] = best_profit
        m["alternativeFreight"] = margin - best_profit
        economic["alternative"] = m["alternativeFreight"] - extras

    policies = not missing(r, data, "budgetUsd")
    if policies:
        m["B"] = amount(data["budgetUsd"])
        hard["budget"] = m["B"] - extras
    authority = flag(data.get("mayConfirm"))
    if authority is None:
        r["missing"].append("mayConfirm")
    elif authority:
        if missing(r, data, "confirmLimitUsd"):
            authority = None
        else:
            m["U"] = amount(data["confirmLimitUsd"])
            auto["confirmation"] = m["U"] - extras
    decide(r, economic, hard, auto, complete=complete, policies=policies, authority=authority, sources=SOURCES)
