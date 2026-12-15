"""Offline acceptance and boundary checks. Never import production or decision data."""
import csv
import unittest
from copy import deepcopy
from decimal import Decimal as D, localcontext
from pathlib import Path
from unittest.mock import patch

from shipper_model import shipper
from carrier_model import carrier
from verify_economics import compare, examples, read_json


class ModelTests(unittest.TestCase):
    def setUp(self):
        self.terms, self.s, self.c = examples()
        self.x = self.terms["guaranteed"]

    def pair(self, x=None):
        x = self.x if x is None else x
        return compare(shipper(x, self.s), carrier(x, self.c))

    def test_hand_cases(self):
        for dock, upper, lower, gap, status, auto in [
            ("reserved", 242500, 245000, -2500, "none", 232500),
            ("guaranteed", 242000, 240000, 2000, "interval", 235000),
        ]:
            with self.subTest(dock=dock):
                p = self.pair(self.terms[dock])
                self.assertEqual(p["enterprise"], dict(upperCents=upper, lowerCents=lower,
                                                       gapCents=gap, status=status))
                self.assertEqual(p["autonomous"]["upperCents"], auto)
                self.assertEqual(p["autonomous"]["status"], "none")
        s, c = shipper(self.x, self.s), carrier(self.x, self.c)
        self.assertEqual([s["amounts"][k] for k in "R P H K M V".split()],
                         [41000, 37450, 500, 30, 3020, 450])
        self.assertEqual([c["amounts"][k] for k in "delta C G Vc".split()],
                         [1050, 7340, 0, 1350])
        self.assertEqual(c["constraints"]["cycle"], 2390)
        self.assertEqual(c["binding"]["enterprise"], ["incremental"])
        self.assertEqual(s["binding"]["enterprise"], ["alternative"])

    def test_one_cent_and_exact_touch(self):
        for k, gap, label in [("50", 0, "point"), ("50.01", -1, "none"),
                              ("50.000001", -1, "none")]:
            self.s["docks"]["guaranteed"]["dockCostUsd"] = k
            result = self.pair()["enterprise"]
            self.assertEqual((result["upperCents"], result["gapCents"], result["status"]),
                             (240000 + gap, gap, label))

    def test_only_alternative_changes(self):
        before = shipper(self.x, self.s)
        self.c["options"][0]["contributionUsd"] = "1400"
        self.assertEqual(self.pair()["enterprise"]["lowerCents"], 245000)
        self.assertEqual(before, shipper(self.x, self.s))

    def test_only_authority_changes(self):
        before = self.pair()
        self.s["confirmLimitUsd"] = "2600"
        after = self.pair()
        self.assertEqual(before["enterprise"], after["enterprise"])
        self.assertEqual(after["autonomous"]["upperCents"], 242000)
        self.assertEqual(after["autonomous"]["gapCents"], 2000)

    def test_trial_not_a_strategy(self):
        for f, outcome in [("2350", "permitted"), ("2400", "approval_required"),
                           ("2420.01", "forbidden")]:
            s = shipper(dict(self.x, baseUsd=f), self.s)
            self.assertEqual(s["authorization"], outcome)
            self.assertIsNone(s["firstOffer"])
            self.assertEqual(s["payment"], "disabled")
        c = carrier(dict(self.x, baseUsd="2399.99"), self.c)
        self.assertEqual(c["authorization"], "forbidden")
        self.assertEqual(c["economic"], "outside")

    def test_private_functions_are_pure(self):
        snapshot = deepcopy((self.x, self.s, self.c))
        with patch("builtins.open", side_effect=AssertionError), patch.object(Path, "open", side_effect=AssertionError):
            for fn, mine, peer in [(carrier, self.c, self.s), (shipper, self.s, self.c)]:
                result = fn(self.x, mine)
                self.assertEqual(set(result["public"]), {"runId", "version", "dock", "driverAssist",
                                                         "assistCents", "waitCapCents", "expiresAt"})
                with self.assertRaises(ValueError):
                    fn(self.x, peer)
        self.assertEqual(snapshot, (self.x, self.s, self.c))

    def test_compare_exact_terms_only(self):
        for x in [self.terms["reserved"], dict(self.x, waitCapUsd="80"),
                  dict(self.x, version=44), dict(self.x, baseUsd="2410")]:
            with self.assertRaises(ValueError):
                compare(shipper(self.x, self.s), carrier(x, self.c))

    def test_missing_vs_impossible_and_expiry(self):
        self.s["checks"]["inventory"] = None
        self.assertEqual(shipper(self.x, self.s)["feasibility"], "unknown")
        self.assertEqual(self.pair()["enterprise"]["status"], "unknown")
        self.s["checks"]["inventory"] = False
        self.assertEqual(self.pair()["enterprise"]["status"], "infeasible")
        self.c["checks"]["driver"] = False
        self.assertEqual(carrier(self.x, self.c)["feasibility"], "infeasible")
        self.assertIsNone(carrier(self.x, self.c)["enterpriseCents"])

    def test_expired_offer_and_bad_time_zone(self):
        expired = dict(self.x, expiresAt=self.x["decisionAt"])
        self.assertEqual(self.pair(expired)["enterprise"]["status"], "infeasible")
        with self.assertRaises(ValueError):
            self.pair(dict(self.x, expiresAt="2026-12-15T12:00:00"))

    def test_unknown_zero_and_inapplicable(self):
        self.s["docks"]["guaranteed"]["dockCostUsd"] = None
        result = shipper(self.x, self.s)
        self.assertIn("dockCostUsd", result["missing"])
        self.assertIsNone(result["enterpriseCents"])
        self.s["docks"]["guaranteed"]["dockCostUsd"] = "0"
        self.assertEqual(shipper(self.x, self.s)["enterpriseCents"], 245000)
        del self.c["assistCostUsd"]
        self.assertIsNone(carrier(self.x, self.c)["enterpriseCents"])
        x = dict(self.x, driverAssist=False)
        del x["assistUsd"]
        del self.c["checks"]["assist"]
        self.assertEqual(carrier(x, self.c)["amounts"]["G"], 0)

    def test_open_revenue_only_on_open_quantity(self):
        before = shipper(self.x, self.s)
        self.s["openUnitUsd"] = "99"
        self.assertEqual(before, shipper(self.x, self.s))
        self.s.update(lockedCartons=900, lockedNetUsd="36900", openUnitUsd="40.0125")
        self.assertEqual(shipper(self.x, self.s)["amounts"]["R"], D("40901.25"))
        self.s["openUnitUsd"] = None
        self.assertIsNone(shipper(self.x, self.s)["economicCents"])
        self.s["lockedCartons"] = 1001
        self.assertEqual(shipper(self.x, self.s)["feasibility"], "infeasible")

    def test_half_cent_and_rounding(self):
        self.s["unitPaidUsd"] = "27.675"
        self.c["options"][0]["contributionUsd"] = "1350.00000001"
        with localcontext() as ctx:
            ctx.prec = 6
            self.assertEqual(shipper(self.x, self.s)["amounts"]["P"], 27675)
            self.assertEqual(carrier(self.x, self.c)["enterpriseCents"], 240001)

    def test_no_duplicate_or_unmodelled_charge(self):
        for fn, data, key in [(shipper, self.s, "reservePerCartonUsd"), (shipper, self.s, "purchaseTotalUsd"),
                              (carrier, self.c, "opportunityInDeltaUsd"), (carrier, self.c, "platformRate"),
                              (carrier, self.c, "extraReeferUsd"), (shipper, self.s, "commissionUsd")]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                fn(self.x, dict(data, **{key: "1"}))
        self.c["assistAccounting"] = "in_costs"
        with self.assertRaises(ValueError):
            carrier(self.x, self.c)
        del self.c["assistCostUsd"]
        self.assertEqual(carrier(self.x, self.c)["amounts"]["G"], 75)

    def test_wait_is_not_guaranteed(self):
        x = dict(self.x, baseUsd="2400")
        for fn, data in [(shipper, self.s), (carrier, self.c)]:
            d = data["docks"]["guaranteed"]
            r = fn(x, data)
            self.assertEqual(r["amounts"]["maximum"], 2550)
            self.assertEqual(r["amounts"]["waitRange"], [0, 75])
            for kind in ["actual", "expected"]:
                d["waiting"] = dict(kind=kind, usd="45", source="synthetic receipt")
                other = fn(x, data)
                self.assertEqual(other["amounts"]["waitAmount"], 45)
                self.assertEqual(other["amounts"]["withWait"], 2520)
                self.assertEqual(other["enterpriseCents"], r["enterpriseCents"])
            d["waiting"]["usd"] = "76"
            with self.assertRaises(ValueError):
                fn(x, data)

    def test_no_phantom_zero_alternative_or_budget(self):
        self.s["options"] = None
        result = shipper(self.x, self.s)
        self.assertIsNone(result["amounts"]["V"])
        self.assertEqual(result["conditionalCents"], 245000)
        self.assertIsNone(result["enterpriseCents"])
        self.s["options"] = []
        self.assertEqual(shipper(self.x, self.s)["enterpriseCents"], 245000)
        self.s["budgetUsd"] = None
        result = shipper(self.x, self.s)
        self.assertEqual(result["economicCents"], 247000)
        self.assertIsNone(result["autoCents"])
        self.assertEqual(self.pair()["enterprise"]["status"], "unknown")

    def test_ignore_infeasible_or_expired_alternative(self):
        for data, key in [(self.s, "futureNetUsd"), (self.c, "contributionUsd")]:
            opt = data["options"][0]
            data["options"].append(dict(opt, id="expired", expiresAt=self.x["decisionAt"], **{key:"60000"}))
            data["options"].append(dict(opt, id="impossible", feasible=False, **{key:"60000"}))
        self.assertEqual(self.pair()["enterprise"]["gapCents"], 2000)
        self.c["options"][0]["comparable"] = False
        self.assertEqual(self.pair()["enterprise"]["status"], "unknown")

    def test_sunk_cost_only_moves_profit_constraint(self):
        before = shipper(self.x, self.s)
        self.s["unitPaidUsd"] = "37.46"
        after = shipper(self.x, self.s)
        self.assertEqual(after["amounts"]["V"], 440)
        self.assertEqual(before["constraints"]["alternative"], after["constraints"]["alternative"])
        self.assertEqual(before["constraints"]["profit"] - after["constraints"]["profit"], 10)

    def test_hard_limit_precedes_permission_and_soft_target(self):
        self.s["profitUsd"] = "4000"
        res = shipper(dict(self.x, baseUsd="0"), self.s)
        self.assertEqual(res["enterpriseCents"], -113000)
        self.assertIn("profit", res["binding"]["enterprise"])
        self.assertEqual(res["authorization"], "forbidden")
        self.s["profitMode"] = "soft"
        res = shipper(self.x, self.s)
        self.assertNotIn("profit", res["constraints"])
        self.assertEqual(res["amounts"]["preference"], 4000)
        self.assertEqual(res["enterpriseCents"], 242000)

    def test_missing_authority(self):
        for data, key in [(self.s, "confirmLimitUsd"), (self.c, "mayQuote")]:
            value = data.pop(key)
            self.assertEqual(self.pair()["enterprise"]["gapCents"], 2000)
            self.assertEqual(self.pair()["autonomous"]["status"], "unknown")
            data[key] = value

    def test_zero_empty_option_and_ties(self):
        self.c["options"][0]["contributionUsd"] = "-300"
        self.c["cycleProfitUsd"] = "0"
        self.assertEqual(carrier(self.x, self.c)["amounts"]["Vc"], 0)
        self.c["cycleProfitUsd"] = "60"
        self.c["options"][0]["contributionUsd"] = "1350"
        self.assertEqual(carrier(self.x, self.c)["binding"]["enterprise"], ["incremental", "cycle"])
        self.c["emptyFeasible"] = False
        self.assertIsNone(carrier(self.x, self.c)["enterpriseCents"])

    def test_policy_layers(self):
        self.c["marketLowUsd"] = "2430"
        self.assertEqual(carrier(self.x, self.c)["enterpriseCents"], 240000)
        self.c["marketLowEnabled"] = True
        self.c["discountEnabled"] = True
        self.c["referenceUsd"] = "2650"
        self.c["docks"]["guaranteed"]["discountUsd"] = "190"
        res = carrier(self.x, self.c)
        self.assertEqual((res["economicCents"], res["enterpriseCents"], res["autoCents"]),
                         (240000, 243000, 246000))
        self.assertEqual(self.pair()["enterprise"]["gapCents"], -1000)

    def test_invalid_decimal_and_scope(self):
        for bad in [27.675, 30, "NaN", "-1", "Infinity", "1e20", "9999999999999999999"]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                shipper(self.x, dict(self.s, unitPaidUsd=bad))
        with self.assertRaises(ValueError):
            carrier(dict(self.x, synthetic=False), self.c)
        with self.assertRaises(ValueError):
            self.pair(dict(self.x, baseUsd="2400.001"))

    def test_unverified_best_cannot_be_called_final(self):
        self.c["options"] = None
        c = carrier(self.x, self.c)
        self.assertIsNone(c["amounts"]["Vc"])
        self.assertIsNone(c["enterpriseCents"])
        self.assertEqual(c["conditionalCents"], 239000)
        self.s["options"].append(dict(self.s["options"][0], id="unknown", feasible=None))
        s = shipper(self.x, self.s)
        self.assertIsNone(s["amounts"]["V"])
        self.assertEqual(s["conditionalCents"], 242000)
        self.assertIsNone(s["enterpriseCents"])

    def test_authority_vs_economics(self):
        self.assertEqual(self.pair()["requiredApprovals"], ["shipper"])
        self.assertEqual(self.pair(self.terms["reserved"])["requiredApprovals"], [])
        self.s["mayConfirm"] = False
        self.assertEqual(self.pair()["autonomous"]["status"], "not_authorized")
        self.assertEqual(self.pair()["enterprise"]["gapCents"], 2000)
        self.c["mayQuote"] = False
        self.assertEqual(self.pair()["requiredApprovals"], ["shipper", "carrier"])

    def test_cost_ledger_uses_only_avoidable_delta(self):
        d = self.c["docks"]["guaranteed"]
        d.update(avoidableEmptyUsd="100", avoidableLoadedUsd="80", allocatedOnlyUsd="220",
                 outboundCostUsd="5000", waitBurdenUsd="10")
        with self.assertRaises(ValueError):
            carrier(self.x, self.c)
        del d["deltaUsd"], d["cycleUsd"]
        m = carrier(self.x, self.c)["amounts"]
        self.assertEqual((m["delta"], m["C"], m["waitBurdenIncluded"]), (-20, 5300, 10))
        d["allocatedOnlyUsd"] = "240"
        d["waiting"] = dict(kind="expected", usd="5", source="simulated")
        other = carrier(self.x, self.c)["amounts"]
        self.assertEqual((other["delta"], other["C"], other["G"]), (-20, 5320, 0))
        self.c["checks"]["coverage"] = None
        self.assertIsNone(carrier(self.x, self.c)["enterpriseCents"])

    def test_hard_and_auto_missing_are_different(self):
        self.c["hardFloorEnabled"] = True
        c = carrier(self.x, self.c)
        self.assertIsNone(c["enterpriseCents"])
        self.assertEqual(c["economicCents"], 240000)
        self.c["hardFloorUsd"] = "2420"
        self.c["discountEnabled"] = True
        c = carrier(self.x, self.c)
        self.assertEqual(c["enterpriseCents"], 242000)
        self.assertIsNone(c["autoCents"])
        self.assertEqual(self.pair()["enterprise"]["status"], "point")

    def test_no_viable_options_vs_zero_and_soft_only(self):
        option = self.s["options"][0]
        self.s.update(profitMode="soft", options=[])
        self.assertEqual(shipper(self.x, self.s)["enterpriseCents"], 245000)
        self.s["options"] = [dict(option, futureNetUsd="37450")]
        r = shipper(self.x, self.s)
        self.assertEqual(r["amounts"]["V"], 0)
        self.assertEqual(r["constraints"]["alternative"], 2870)

    def test_tie_sources_and_missed_horizon(self):
        self.s.update(profitUsd="450", budgetUsd="2570")
        r = shipper(self.x, self.s)
        self.assertEqual(r["binding"]["enterprise"], ["profit", "alternative", "budget"])
        self.assertEqual(set(r["sources"]), set(r["constraints"]))
        self.assertIn("S14.budget", r["sources"]["budget"])
        self.s["options"][0]["settleAt"] = self.x["pickupAt"]
        self.assertIsNone(shipper(self.x, self.s)["autoCents"])
        self.c["options"][0]["observedAt"] = self.x["expiresAt"]
        self.assertIsNone(carrier(self.x, self.c)["autoCents"])

    def test_duplicate_keys_and_stale_private_records(self):
        with patch.object(Path, "read_text", return_value='{"amount":"10","amount":"10"}'):
            with self.assertRaises(ValueError):
                read_json(Path("unused"))
        self.c["validUntil"] = self.x["decisionAt"]
        self.assertEqual(self.pair()["enterprise"]["status"], "unknown")
        self.assertIsNone(carrier(self.x, self.c)["autoCents"])

    def test_approval_is_insufficient_for_excessive_spend(self):
        self.s["confirmLimitUsd"] = "9999"
        self.s["budgetUsd"] = "2500"
        r = shipper(dict(self.x, baseUsd="2400"), self.s)
        self.assertEqual((r["economic"], r["enterprise"], r["authorization"]),
                         ("inside", "outside", "forbidden"))
        self.assertEqual(r["autoCents"], 235000)

    def test_fixed_cost_placement_leaves_both_requirements_unchanged(self):
        c = carrier(self.x, self.c)
        self.c["assistAccounting"] = "in_costs"
        cost = D(self.c.pop("assistCostUsd"))
        d = self.c["docks"]["guaranteed"]
        for key in ("deltaUsd", "cycleUsd"):
            d[key] = str(D(d[key]) + cost)
        result = carrier(self.x, self.c)
        self.assertEqual(result["constraints"], c["constraints"])
        self.assertEqual(result["amounts"]["G"], 75)

    def test_verified_options_are_maximized_not_summed(self):
        for data, key in [(self.s, "futureNetUsd"), (self.c, "contributionUsd")]:
            existing = data["options"][0]
            data["options"].extend([dict(existing, id="equal"),
                                    dict(existing, id="worse", **{key: "15"})])
        self.assertEqual(self.pair()["enterprise"]["gapCents"], 2000)
        self.assertEqual(carrier(self.x, self.c)["bestVerified"], ["other-load", "equal"])
        self.c["incrementUsd"] = "1350"
        self.assertEqual(carrier(self.x, self.c)["amounts"]["contributionDrivers"], ["I", "Vc"])

    def test_unknown_budget_cannot_be_filled_by_permission(self):
        self.s["budgetUsd"] = None
        r = shipper(dict(self.x, baseUsd="2300"), self.s)
        self.assertEqual((r["economic"], r["enterprise"], r["authorization"]),
                         ("inside", "unknown", "unknown"))
        self.assertEqual(r["economicCents"], 242000)

    def test_public_money_has_only_contract_cents(self):
        result = carrier(dict(self.x, baseUsd="2400"), self.c)
        self.assertEqual(result["public"]["maxCents"], 255000)
        self.assertEqual(result["public"]["baseCents"], 240000)
        self.assertFalse(set(result["public"]).intersection({"Vc", "G", "autoCents", "enterpriseCents"}))

    def test_malformed_ledger_and_coverage(self):
        self.c["docks"]["guaranteed"]["cycleUsd"] = "900"
        with self.assertRaises(ValueError):
            carrier(self.x, self.c)
        self.s["checks"]["coverage"] = False
        self.assertIsNone(shipper(self.x, self.s)["enterpriseCents"])

    def test_formula_map_traces_research_and_sides(self):
        def rows(name):
            with Path(__file__).with_name(name).open(encoding="utf-8", newline="") as fh:
                return list(csv.DictReader(fh))

        params = {r["parameter_id"]: r for r in rows("parameters.csv")}
        mapped = {r["parameter_id"]: r for r in rows("model-inputs.csv")}
        nodes = {r["node_id"]: r for r in rows("model-nodes.csv")}
        formulas = rows("formula-map.csv")
        keys = {r["symbol"] for r in formulas}
        self.assertEqual(len(keys), len(formulas))
        self.assertTrue(set("F A W R P H K M L V B U delta C G O I T Vc".split()) <= keys)
        for row in formulas:
            side = row["owner"]
            self.assertIn(side, {"public", "shipper", "carrier"})
            for key in row["parameter_ids"].split():
                self.assertEqual(params[key]["owner"], side)
                self.assertEqual(mapped[key]["unit"], params[key]["unit"])
                self.assertIn(params[key]["source_class"], {"D", "A"})
            for key in row["node_ids"].split():
                self.assertIn(nodes[key]["owner"], {"public", side})
            self.assertTrue(row["basis"])
        self.assertEqual(next(r for r in formulas if r["symbol"] == "U")["parameter_ids"], "")


if __name__ == "__main__":
    unittest.main()
