"""Independent regression, temporal isolation and boundary tests for 01.5.4B."""
from copy import deepcopy
import csv
from datetime import date, timedelta
from decimal import Decimal as D
from io import StringIO
import json
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch

import historical_feasibility as h


class HistoryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cfg = h.config()
        cls.markets, cls.old = h.market_panel(h.DATA, cls.cfg)
        cls.days = {m["asOf"]: m for m in cls.markets}
        cls.sample = h.examples()
        cls.partial = h.read_json(h.HERE / "sensitivity/config.json")["partialSale"]
        cls.summary = h.read_json(h.STUDY / "summary.json")

    def case(self, name="D1.totals", day="2024-01-25", **changes):
        options = dict(self.cfg["scenarios"][name], **changes)
        return h.pair(self.days[day], name, options, self.sample, self.partial, self.cfg["design"]["staticVUsd"])

    def test_keys_and_splits(self):
        self.assertEqual(list(self.days), sorted(self.days))
        self.assertEqual(len(self.days), 136)
        self.assertEqual(len({m["purchase"]["reportDate"] for m in self.markets}), 136)
        stats = h.quality(self.markets, self.old)
        for period, n, full in [("2023", 19, 18), ("2024", 52, 51), ("2025+", 65, 41), ("all", 136, 110)]:
            r = stats[period]
            self.assertEqual((r["n"], r["complete"], r["incomplete"]), (n, full, n - full))
        self.assertEqual(stats["all"]["missing"], {"sale.not_reported": 1, "sale.outside_window": 24,
                                                  "freight.outside_window": 2, "capacity.outside_window": 2})
        self.assertNotIn("2026-09-01", self.days)
        self.assertEqual([v["reason"] for v in self.old["missing"]], ["no_snapshot"] * 5)

    def test_source_window_and_contract(self):
        for m in self.markets:
            self.assertLessEqual(set(m), {*h.FIELDS, "missing", "asOf"})
            for key in set(h.FIELDS) & m.keys():
                obs = m[key]
                self.assertEqual(date.fromisoformat(m["asOf"]) - date.fromisoformat(obs["reportDate"]),
                                 timedelta(days=obs["ageDays"]))
                self.assertTrue(1 <= obs["ageDays"] <= 7)
                for field, value in obs.items():
                    if "usd" in field.lower():
                        self.assertIsInstance(value, str)
            self.assertEqual(m["purchase"]["ageDays"], 1)
            if "capacity" in m:
                self.assertEqual(m["capacity"]["reportDate"], m["freight"]["reportDate"])
                self.assertEqual(m["freight"]["lane"], "return")
        m = self.days["2025-12-18"]
        self.assertEqual(D(m["freight"]["referenceUsd"]), 2750)
        self.assertNotIn("sale", m)
        with self.assertRaises(ValueError):
            self.case("D0.2600", m["asOf"])

    def test_delay_only_removes_data(self):
        for m in self.markets:
            for lag in ("D1.weeklyLag", "D1.allLag"):
                after, reasons = h.available(m, self.cfg["scenarios"][lag])
                self.assertEqual(len(after) + len(reasons), 5)
                for key, value in after.items():
                    self.assertEqual(value, m[key])
                if lag == "D1.allLag":
                    self.assertNotIn("purchase", after)
                else:
                    self.assertIn("purchase", after)
                    self.assertTrue(all(v["ageDays"] >= 3 for k, v in after.items() if k != "purchase"))
        self.assertIsNone(self.case("D1.allLag")["reserved"]["enterprise"]["gapCents"])

    def test_d0_every_observation(self):
        for name, expected in [("D0.2600", {"none": 110}), ("D0.2650", {"none": 1, "interval": 109})]:
            pairs = [self.case(name, m["asOf"]) for m in self.markets if not m["missing"]]
            self.assertEqual(h.counts(p["reserved"]["enterprise"]["status"] for p in pairs), expected)
            self.assertTrue(all(p["guaranteed"]["enterprise"]["status"] == "interval" for p in pairs))
            for p in pairs:
                m = self.days[p["asOf"]]
                for dock in h.DOCKS:
                    plan = p[dock]
                    a = plan["shipper"]["amounts"]
                    self.assertEqual((a["P"], a["R"]), (D(m["purchase"]["usdPerCarton"]) * 1000,
                                                        D(m["sale"]["usdPerCarton"]) * 1000))
                    self.assertEqual((a["V"], a["openCartons"], a["lockedNet"]), (450, 1000, 0))
                    self.assertEqual(plan["carrier"]["amounts"]["Vc"], 1350)
                    self.assertNotIn("marketLow", plan["carrier"]["constraints"])

    def test_exception_and_binding(self):
        row = self.case("D0.2650", "2023-08-31")
        self.assertEqual(row["reserved"]["enterprise"]["gapCents"], -2500)
        self.assertEqual(row["guaranteed"]["enterprise"]["gapCents"], 2000)
        self.assertEqual(row["reserved"]["shipper"]["constraints"]["alternative"], 2425)
        self.assertEqual(self.case("D0.2600", "2023-08-31")["reserved"]["shipper"]["binding"]["enterprise"],
                         ["alternative", "budget"])

    def test_local_clock_and_same_order(self):
        for m in self.markets:
            p = self.case(day=m["asOf"])
            day = date.fromisoformat(m["asOf"])
            for dock in h.DOCKS:
                a, b = (p[dock][k] for k in ("shipper", "carrier"))
                self.assertEqual(a["terms"], b["terms"])
                terms = a["terms"]
                t = h.timestamp(terms["decisionAt"])
                self.assertEqual(t.astimezone(h.ZONE).date(), day)
                self.assertEqual((t.hour, terms["dock"], terms["runId"]), (8, dock, p["runId"]))
                self.assertEqual(h.timestamp(terms["settleAt"]).date(), day + timedelta(days=31))
                for side in (a, b):
                    evidence = side["evidence"]
                    self.assertTrue(h.timestamp(evidence["validFrom"]) <= t < h.timestamp(evidence["validUntil"]))
                    self.assertEqual(evidence["version"], int(m["asOf"].replace("-", "")))
                option = h.carrier_input(terms, self.sample[2], None)["options"][0]
                self.assertEqual(option["settleAt"], terms["settleAt"])
                self.assertTrue(h.timestamp(option["observedAt"]) <= t < h.timestamp(option["expiresAt"]))
            with self.assertRaises(ValueError):
                h.compare(p["reserved"]["shipper"], p["guaranteed"]["carrier"])
        self.assertTrue(self.case()["reserved"]["shipper"]["terms"]["decisionAt"].endswith("-08:00"))
        self.assertTrue(self.case(day="2023-08-31")["reserved"]["shipper"]["terms"]["decisionAt"].endswith("-07:00"))

    def test_fixed_sale_and_missing_references(self):
        a = self.case()["reserved"]["shipper"]["amounts"]
        self.assertEqual((a["openCartons"], a["lockedNet"], a["R"]), (100, 36900, 40150))
        for day in ("2023-08-24", "2025-12-18"):
            self.assertEqual(self.case(day=day)["category"], "missing")
            self.assertEqual(self.case("D2.locked", day)["reserved"]["shipper"]["amounts"]["R"], 41000)
        self.assertEqual(self.case(day="2024-12-27")["category"], "guaranteedOnly")
        self.assertEqual(self.case("D1.floor", "2024-12-27")["category"], "missing")
        self.assertEqual(self.case("D2.expiredSale")["category"], "missing")

    def test_cost_and_cap_are_separate(self):
        base = self.case()["guaranteed"]
        saving = self.case("D2.noSaving")["guaranteed"]
        cap = self.case("D2.cap")["guaranteed"]
        for plan, expected in [(base, (1050, 7340, 75, 5000)), (saving, (1100, 7390, 75, 0)),
                               (cap, (1050, 7340, 100, 2500))]:
            a = plan["carrier"]["amounts"]
            self.assertEqual((a["delta"], a["C"], a["W"], plan["enterprise"]["gapCents"]), expected)
            self.assertIsNone(a["waitAmount"])
        self.assertEqual(cap["carrier"]["constraints"], base["carrier"]["constraints"])
        self.assertEqual(saving["shipper"], base["shipper"])

    def test_private_isolation_and_purity(self):
        before = deepcopy((self.days, self.sample, self.cfg))
        for name in ("D2.budget", "D2.dockCost", "D2.locked", "D2.confirm", "D2.open"):
            for dock in h.DOCKS:
                self.assertEqual(self.case(name)[dock]["carrier"], self.case()[dock]["carrier"])
        for name in ("D2.otherLoad", "D2.loadUnavailable", "D1.floor", "D2.driver", "D2.noSaving"):
            for dock in h.DOCKS:
                self.assertEqual(self.case(name)[dock]["shipper"], self.case()[dock]["shipper"])
        self.assertEqual(before, (self.days, self.sample, self.cfg))

    def test_no_external_approval_inference(self):
        for name, expected in [("D2.noAuthority", "unknown"), ("D2.confirm", "autonomous_exists"),
                               ("D1.totals", "approval_needed_throughout")]:
            plan = self.case(name)["guaranteed"]
            self.assertEqual(plan["enterprise"], self.case()["guaranteed"]["enterprise"])
            self.assertEqual(plan["action"], expected)
            for owner in ("shipper", "carrier"):
                self.assertEqual(plan[owner]["payment"], "disabled")
                self.assertIsNone(plan[owner]["firstOffer"])
        unknown = self.case("D2.noAuthority")
        self.assertEqual(unknown["category"], "missing")
        self.assertIsNone(unknown["guaranteed"]["autonomous"]["gapCents"])
        self.assertEqual(unknown["guaranteed"]["requiredApprovals"], [])

    def test_blocks_and_exclusions(self):
        for name in ("D2.driver", "D2.dockUnavailable"):
            p = self.case(name)
            self.assertEqual(p["category"], "infeasible")
            self.assertIsNone(p["guaranteed"]["enterprise"]["gapCents"])
        self.assertEqual(self.case("D2.dockUnavailable")["reserved"], self.case()["reserved"])
        alt = self.case("D2.loadUnavailable")["reserved"]["carrier"]
        self.assertEqual(alt["excluded"], {"other-load": "infeasible"})
        self.assertEqual(alt["binding"]["enterprise"], ["cycle"])
        self.assertEqual(alt["bestVerified"], ["direct-empty"])
        for name in ("D1.records", "D1.split"):
            self.assertEqual(self.case(name)["reserved"]["enterprise"]["status"], "unknown")
            self.assertIsNone(self.case(name)["reserved"]["enterprise"]["gapCents"])

    def test_point_and_reverse_cases(self):
        for name in ("D2.noSaving", "D2.otherLoad"):
            p = self.case(name)
            self.assertEqual(p["guaranteed"]["enterprise"]["status"], "point")
            self.assertEqual(p["category"], "guaranteedOnly")
        p = self.case("D2.budget")
        self.assertEqual(p["category"], "both")
        self.assertEqual(h.classify([p["reserved"], self.case()["reserved"]]), "reservedOnly")
        a = h.paired_stats([self.case("D1.floor", "2023-08-31")])
        self.assertEqual((a["narrower"], a["pairs"]), (1, {"neither": 1}))

    def test_quartiles_and_ties(self):
        self.assertEqual(h.quantiles([None, -1, 0, 1, 6])["p25_50_75"], ["-0.25", "0.5", "2.25"])
        self.assertEqual(h.quantiles([None]), {"n": 0, "p25_50_75": []})
        s = self.summary["results"]["D0.2600"]["all"]["reserved"]["shipper"]["enterprise"]
        self.assertEqual(s["hitShares"], {"alternative": "1/110", "budget": "110/110"})
        self.assertEqual(s["tieShare"], "1/110")

    def test_coverage_denominators(self):
        for name in self.cfg["scenarios"]:
            groups = self.summary["results"][name]
            full = groups["all"]
            self.assertEqual(sum(groups[s]["n"] for s in h.SPLITS), full["n"])
            for g in groups.values():
                self.assertEqual(sum(g["pairs"].values()), g["n"])
                self.assertEqual(g["eligible"], g["n"] - g["pairs"].get("missing", 0) - g["pairs"].get("infeasible", 0))
                self.assertEqual(sum(v["n"] for v in g["capacity"].values()), g["n"])
                for dock in h.DOCKS:
                    self.assertEqual(sum(g[dock]["enterprise"]["status"].values()), g["n"])
        raw = h.encode(self.summary)
        for key in ("futureNetUsd", "contributionUsd", "lockedNetUsd", "validFrom", "terms", "runId", "amounts"):
            self.assertNotIn('"' + key + '"', raw)

    def test_specific_vehicle_dates_only(self):
        info = list(h.vehicle_diagnostics(h.DATA, self.markets, self.cfg["design"]["fuelOnly"]))
        self.assertEqual([v["asOf"] for v in info], ["2024-01-25", "2024-02-01"])
        self.assertEqual(info[0]["dieselUsd"], D("4.504"))
        self.assertEqual(info[0]["cycleUsd"].quantize(D(".01")), D("6566.83"))
        for v in info:
            self.assertEqual(self.case(day=v["asOf"])["reserved"]["carrier"]["amounts"]["C"], 7390)
            self.assertEqual(self.case("D1.split", v["asOf"])["category"], "missing")

    def test_decision_isolation_without_outcome_files(self):
        # Rebuild all decisions from an allowlisted copy with no outcomes or local result files.
        h.LOCAL.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=h.LOCAL) as directory:
            root = Path(directory)
            for path in self.cfg["inputsSha256LF"]:
                if path.startswith(("data/decision/", "data/scenarios/")):
                    rel = Path(path).relative_to("data")
                    (root / rel).parent.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(h.DATA / rel, root / rel)
            self.assertFalse((root / self.cfg["postOnly"]["source"]).exists())
            with patch.object(h, "evaluate_later", side_effect=AssertionError):
                summary, files = h.render(root)
            self.assertEqual(summary, self.summary)
            pairs = list(csv.DictReader(StringIO(files["pairs.csv"])))
            keys = self.cfg["design"]["pairKey"]
            self.assertEqual(len({tuple(r[k] for k in keys) for r in pairs}), len(pairs))
            self.assertEqual(len(pairs), 2 * 110 + (len(self.cfg["scenarios"]) - 2) * 136)
            self.assertEqual(files["plans.csv"].count("\n"), 2 * len(pairs) + 1)
            index = root / h.CURRENT
            with index.open("a", encoding="utf-8") as f:
                f.write("\n" + index.read_text(encoding="utf-8").splitlines()[1] + "\n")
            with self.assertRaisesRegex(ValueError, "duplicate"):
                h.market_panel(root, self.cfg)
            with self.assertRaisesRegex(ValueError, "input hash"):
                h.config(root)

    def test_post_only_open_sales(self):
        with patch.object(h, "pair", side_effect=AssertionError), patch.object(h, "decisions", side_effect=AssertionError):
            stats, files = h.evaluate_later(h.DATA, self.cfg, self.markets)
        self.assertEqual(stats["sevenDaySalePairs"], 92)
        self.assertEqual([stats[key]["matched"] for key in (*h.SPLITS, "all")], [18, 51, 39, 108])
        records = list(csv.DictReader(StringIO(files["post.csv"])))
        self.assertEqual(len({r["purchaseDate"] for r in records}), 110)
        for item in records:
            if item["matched"] == "True":
                self.assertGreater(item["laterDate"], item["asOf"])
                self.assertEqual(D(item["partialDeltaUsd"]), D(item["perCartonUsd"]) * 100)
                self.assertEqual(D(item["allOpenDeltaUsd"]), D(item["partialDeltaUsd"]) * 10)
            else:
                self.assertEqual(item["partialDeltaUsd"], "")

    def test_check_compares_not_rewrites(self):
        with (patch.object(h, "render", return_value=(self.summary, {})),
              patch.object(Path, "write_text", side_effect=AssertionError),
              patch.object(Path, "mkdir", side_effect=AssertionError), patch("builtins.print")):
            h.run(check=True)
            with patch.object(h, "read_json", return_value={}), self.assertRaisesRegex(ValueError, "drift"):
                h.run(check=True)


if __name__ == "__main__":
    unittest.main()
