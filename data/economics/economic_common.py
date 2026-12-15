"""Pure helpers for the offline, single-lot USD exercise. No file access."""
from datetime import datetime
from decimal import Decimal, ROUND_CEILING, ROUND_FLOOR, localcontext
import re

ZERO = Decimal("0")
MAX_CENTS = 2**53 - 1


def only(obj, keys):
    if not isinstance(obj, dict) or set(obj).difference(keys.split()):
        raise ValueError(f"unexpected or duplicate cost representation, allowed: {keys}")


def amount(value, *, signed=False, cents=False):
    """Bound input size so sums and carton products fit the local precision exactly."""
    if not isinstance(value, str) or not re.fullmatch(r"-?[0-9]{1,12}(?:\.[0-9]{1,12})?", value):
        raise ValueError("expected a plain USD decimal string")
    n = Decimal(value)
    if (not signed and n < 0) or (cents and n * 100 != int(n * 100)):
        raise ValueError("invalid sign or fractional contract cent")
    return n


def boundary(value, upper):
    if value is None:
        return None
    n = int((value * 100).to_integral_value(rounding=ROUND_FLOOR if upper else ROUND_CEILING))
    if abs(n) > MAX_CENTS:
        raise ValueError("unsafe integer cents")
    return n


def timestamp(value):
    if not isinstance(value, str) or "T" not in value:
        raise ValueError("expected timestamp")
    dt = datetime.fromisoformat(value.removesuffix("Z") + ("+00:00" if value.endswith("Z") else ""))
    if dt.utcoffset() is None:
        raise ValueError("timezone required")
    return dt


def flag(value):
    if value is not None and type(value) is not bool:
        raise ValueError("expected true, false or null")
    return value


def missing(result, data, keys):
    absent = [k for k in keys.split() if data.get(k) is None]
    result["missing"].extend(absent)
    return bool(absent)


def best_option(r, options, terms, value_key, baseline=None):
    """null = unresolved search, [] = confirmed none. Compare only complete paths."""
    if options is None:
        r["missing"].append("options")
        r["optionStatus"] = "unknown"
        return baseline, False
    if not isinstance(options, list):
        raise ValueError("expected a list of alternatives")
    now = timestamp(terms["decisionAt"])
    paths = {} if baseline is None else {"direct-empty": baseline}
    known = True
    seen = set(paths)
    for opt in options:
        only(opt, "id feasible comparable observedAt expiresAt settleAt " + value_key)
        name = opt.get("id")
        if not isinstance(name, str) or not name or name in seen:
            raise ValueError("alternative needs a unique id")
        seen.add(name)
        if flag(opt.get("feasible")) is False:
            r["excluded"][name] = "infeasible"
            continue
        if opt.get("expiresAt") and timestamp(opt["expiresAt"]) <= now:
            r["excluded"][name] = "expired"
            continue
        if not (opt.get("feasible") and flag(opt.get("comparable"))
                and opt.get("observedAt") and timestamp(opt["observedAt"]) <= now
                and opt.get("expiresAt") and opt.get("settleAt")
                and timestamp(opt["settleAt"]) == timestamp(terms["settleAt"])
                and opt.get(value_key) is not None):
            known = False
            r["missing"].append(f"options.{name}.comparableEvidence")
            continue
        paths[name] = amount(opt[value_key], signed=True)
    best = max(paths.values(), default=None)
    r["bestVerified"] = [name for name, value in paths.items() if value == best]
    r["optionStatus"] = ("verified" if paths else "absent") if known else "unknown"
    return best, known


def decide(r, economic, hard, automatic, *, complete, policies, authority, sources):
    """Retain exact conditions, and round each independently reported bound just once."""
    upper = r["owner"] == "shipper"
    pick = min if upper else max
    price = r["amounts"]["F"]
    constraints = r["constraints"]
    limits = {}
    for name, extra in (("economic", economic), ("enterprise", hard), ("auto", automatic)):
        constraints.update(extra)
        limit = pick(constraints.values(), default=None)
        limits[name] = limit
        r["binding"][name] = [key for key, value in constraints.items() if value == limit]

    r["sources"] = {key: list(sources[key]) for key in constraints}
    r["actionPermission"] = authority

    def status(name, known):
        v = limits[name]
        if v is not None and ((upper and v < 0) or
                              (price is not None and (price > v if upper else price < v))):
            return "outside"
        if not known:
            return "unknown"
        if v is None:
            return "unbounded"
        return "range_only" if price is None else "inside"

    firm = complete and policies
    r["economic"] = status("economic", complete)
    r["enterprise"] = status("enterprise", firm)
    if complete:
        r["economicCents"] = boundary(limits["economic"], upper)
    if firm:
        r["enterpriseCents"] = boundary(limits["enterprise"], upper)
        if authority:
            r["autoCents"] = boundary(limits["auto"], upper)
    else:
        r["conditionalCents"] = boundary(limits["enterprise"], upper)
    if r["enterprise"] == "outside":
        r["authorization"] = "forbidden"
    elif not firm or authority is None:
        r["authorization"] = "unknown"
    elif not authority or status("auto", True) == "outside":
        r["authorization"] = "approval_required"
    else:
        r["authorization"] = "range_only" if price is None else "permitted"


def quote(r, x, dock):
    has_assist = x["driverAssist"]
    if not has_assist and x.get("assistUsd") is not None and amount(x["assistUsd"]) != 0:
        raise ValueError("cannot charge for unselected help")
    a = amount(x["assistUsd"], cents=True) if has_assist else ZERO
    w = amount(x["waitCapUsd"], cents=True)
    f = amount(x["baseUsd"], cents=True) if x.get("baseUsd") is not None else None
    public = {k: x[k] for k in ("runId", "version", "dock", "driverAssist", "expiresAt")}
    public.update(assistCents=boundary(a, True), waitCapCents=boundary(w, True))
    amounts = r["amounts"]
    amounts.update(F=f, A=a, W=w, waitRange=[ZERO, w], waitAmount=None, waitKind="unknown")
    if f is not None:
        amounts.update(maximum=f + a + w, spendRange=[f + a, f + a + w])
        public.update(baseCents=boundary(f, True), maxCents=boundary(f + a + w, True))
    evidence = dock.get("waiting")
    if evidence is not None:
        only(evidence, "kind usd source")
        if evidence.get("kind") not in ("actual", "expected") or not evidence.get("source"):
            raise ValueError("waiting needs a separate source and kind")
        wait = amount(evidence.get("usd"))
        if wait > w:
            raise ValueError("waiting compensation exceeds cap")
        amounts.update(waitAmount=wait, waitKind=evidence["kind"])
        if f is not None:
            amounts["withWait"] = f + a + wait
    r["public"] = public


def evaluate(x, data, owner, fields, dock_fields, checks, calculate):
    """Preflight is shared. Each call accepts one private document and one public version."""
    only(x, "synthetic runId currency decisionAt settleAt expiresAt pickupAt deliveryAt cartons "
            "driverAssist assistUsd dock version waitCapUsd baseUsd")
    only(data, "synthetic runId version owner source validFrom validUntil checks docks options " + fields)
    if (x.get("synthetic") is not True or data.get("synthetic") is not True
            or data.get("owner") != owner or x.get("currency") != "USD"
            or not isinstance(x.get("runId"), str) or not x["runId"]
            or x["runId"] != data.get("runId") or x.get("dock") not in ("reserved", "guaranteed")
            or not data.get("source")):
        raise ValueError("wrong scope, source, owner or run")
    for value in (x.get("version"), data.get("version"), x.get("cartons")):
        if type(value) is not int or not 0 < value <= 10**9:
            raise ValueError("invalid version or carton count")
    r = dict(owner=owner, terms=dict(x), actionPermission=None, sources={}, optionStatus="unchecked",
             evidence={key: data[key] for key in ("source", "version", "validFrom", "validUntil") if key in data},
             feasibility="unknown", economic="unknown", enterprise="unknown",
             authorization="unknown", firstOffer=None, payment="disabled", public={}, amounts={},
             constraints={}, binding={}, missing=[], blocked=[], excluded={}, bestVerified=[],
             economicCents=None, enterpriseCents=None, autoCents=None, conditionalCents=None)
    time_keys = "decisionAt expiresAt pickupAt deliveryAt settleAt"
    if not missing(r, x, time_keys):
        now, expiry, pickup, delivery, end = [timestamp(x[k]) for k in time_keys.split()]
        if now >= expiry:
            r["blocked"].append("expired")
        if not now <= pickup < delivery <= end:
            r["blocked"].append("schedule")
        if not missing(r, data, "validFrom validUntil"):
            if not timestamp(data["validFrom"]) <= now < timestamp(data["validUntil"]):
                r["missing"].append("currentPrivateEvidence")
    docks = data.get("docks", {})
    only(docks, "reserved guaranteed")
    dock = docks.get(x["dock"], {})
    only(dock, "ready waiting " + dock_fields)
    facts = data.get("checks", {})
    only(facts, checks + " assist coverage")
    required = {key: facts.get(key) for key in checks.split()}
    required["dock.ready"] = dock.get("ready")
    if flag(x.get("driverAssist")) is None:
        r["missing"].append("driverAssist")
    elif x["driverAssist"]:
        required["assist"] = facts.get("assist")
    for key, value in required.items():
        if flag(value) is None:
            r["missing"].append(key)
        elif not value:
            r["blocked"].append(key)
    if r["blocked"] or r["missing"]:
        if r["blocked"]:
            r.update(feasibility="infeasible", authorization="forbidden")
        return r
    r["feasibility"] = "feasible"
    if not flag(facts.get("coverage")):
        r["missing"].append("verifiedNonOverlappingCosts")
    missing(r, x, "waitCapUsd assistUsd" if x["driverAssist"] else "waitCapUsd")
    if not r["missing"]:
        with localcontext() as ctx:
            ctx.prec = 64
            quote(r, x, dock)
            calculate(r, x, data, dock)
    return r
