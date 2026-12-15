"""Independent cents and invariants for the 01.5.4A synthetic study."""
from collections import Counter
from copy import deepcopy
import csv
from decimal import Decimal as D, localcontext
from io import StringIO
import json
from pathlib import Path
import unittest
from unittest.mock import patch

import sensitivity as study


class SensitivityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cfg = study.load_config()
        cls.sample = study.examples()
        cls.groups = {}
        for row in study.rows(cls.cfg):
            cases = cls.groups.setdefault(row["group"], {})
            if row["case"] in cases:
                raise AssertionError("duplicate case")
            cases[row["case"]] = row
        cls.base = cls.groups["terms"]["guaranteed"]
        cls.diag = cls.groups["diagnostic"]

    def trial(self, **changes):
        return study.trial(self.sample, self.cfg, changes)

    def gaps(self, group, labels, expected, layer="enterprise"):
        observed = [self.groups[group][label][layer]["gapCents"] for label in labels.split()]
        self.assertEqual(observed, expected, group)

    def test_baselines_and_sources(self):
        self.gaps("terms", "reserved guaranteed", [-2500, 2000])
        self.gaps("terms", "reserved guaranteed", [-12500, -5000], "autonomous")
        self.assertEqual(self.base["requiredApprovals"], ["shipper"])
        s, c = self.base["shipper"], self.base["carrier"]
        self.assertEqual(s["constraints"], dict(profit=2470, alternative=2420, budget=2450, confirmation=2350))
        self.assertEqual(c["constraints"], dict(incremental=2400, cycle=2390, nonnegative=0))
        self.assertEqual(s["headroom"]["economic"]["nextDistinctUsd"], 50)
        self.assertEqual(s["headroom"]["enterprise"]["nextDistinctUsd"], 30)
        self.assertEqual(s["headroom"]["auto"]["nextDistinctUsd"], 70)
        self.assertEqual(c["headroom"]["enterprise"]["nextConstraints"], ["cycle"])
        self.assertEqual(c["headroom"]["enterprise"]["nextDistinctUsd"], 10)

    def test_ties_and_slack(self):
        s = self.diag["triple-tie"]["shipper"]
        self.assertEqual(s["binding"]["enterprise"], ["profit", "alternative", "budget"])
        self.assertEqual(s["headroom"]["enterprise"]["runnerUpUsd"], 0)
        self.assertIsNone(s["headroom"]["enterprise"]["nextDistinctUsd"])
        c = self.groups["Vc"]["1340"]["carrier"]
        self.assertEqual(c["binding"]["enterprise"], ["incremental", "cycle"])
        self.assertEqual(c["headroom"]["enterprise"]["runnerUpUsd"], 0)
        self.assertEqual(c["headroom"]["enterprise"]["nextDistinctUsd"], 2390)
        self.assertEqual(self.diag["floor-tie"]["carrier"]["binding"]["enterprise"],
                         ["incremental", "hardFloor", "marketLow"])

    def test_dock_thresholds(self):
        self.gaps("K", "49.99 50 50.01", [1, 0, -1])
        self.gaps("S", "0 29.99 30 30.01 50", [-3000, -1, 0, 1, 2000])
        self.gaps("W", "94.99 95 95.01", [1, 0, -1])
        for label, row in self.groups["S"].items():
            m = row["carrier"]["amounts"]
            self.assertEqual((m["delta"], m["C"], m["W"]), (1100 - D(label), 7390 - D(label), 75))

    def test_dock_isolation(self):
        self.gaps("terms", "reserved W-only S-only K-only guaranteed", [-2500, 0, 2500, -5500, 2000])
        self.assertEqual(self.groups["terms"]["W-only"]["carrier"]["constraints"],
                         self.groups["terms"]["reserved"]["carrier"]["constraints"])
        self.assertEqual(self.groups["terms"]["S-only"]["shipper"]["constraints"],
                         self.groups["terms"]["reserved"]["shipper"]["constraints"])

    def test_all_81_actual_comparisons(self):
        values = "0 10 20 30 40 50 60 80 100".split()
        grid = self.groups["K-S"]
        self.assertEqual(len(grid), 81)
        for k in values:
            for s in values:
                with self.subTest(K=k, S=s):
                    row = grid[f"{k}/{s}"]
                    expected = (D(s) - D(k)) * 100
                    self.assertEqual(row["enterprise"]["gapCents"], expected)
                    self.assertEqual(row["autonomous"]["gapCents"], (D(s) - 100) * 100)
                    self.assertEqual(row["shipper"]["amounts"]["K"], D(k))
                    self.assertEqual(row["carrier"]["amounts"]["C"], 7390 - D(s))
        self.assertEqual(Counter(r["enterprise"]["status"] for r in grid.values()),
                         {"none": 36, "point": 9, "interval": 36})

    def test_budget_and_competing_load(self):
        self.gaps("Vc", "1339.99 1340 1340.01 1369.99 1370 1370.01", [3000, 3000, 2999, 1, 0, -1])
        self.gaps("B", "2549.99 2550 2550.01 2569.99 2570 2570.01 2600", [-1, 0, 1, 1999, 2000, 2000, 2000])
        self.assertEqual(self.groups["B"]["2570"]["shipper"]["binding"]["enterprise"], ["alternative", "budget"])
        grid = self.groups["B-Vc"]
        self.assertEqual(len(grid), 56)
        for r in grid.values():
            a = r["changes"]
            self.assertEqual(r["shipper"], self.groups["B"][a["B"]]["shipper"])
            self.assertEqual(r["carrier"], self.groups["Vc"][a["Vc"]]["carrier"])

    def test_other_breakpoints(self):
        for group, labels in [
            ("R", "40979.99 40980 40980.01"), ("O", "4969.99 4970 4970.01"),
            ("H", "520.01 520 519.99"), ("L", "470.01 470 469.99"), ("V", "470.01 470 469.99"),
            ("I", "1370.01 1370 1369.99"), ("T", "80.01 80 79.99"),
            ("unitPaidUsd", "37.52001 37.52 37.51999"), ("assistCostUsd", "95.01 95 94.99"),
            ("deductionsUsd", "20.01 20 19.99"), ("hardFloorUsd", "2420.01 2420 2419.99"),
            ("marketLowUsd", "2420.01 2420 2419.99"),
        ]:
            self.gaps(group, labels, [-1, 0, 1])
        self.gaps("R", "41029.99 41030 41030.01", [4999, 5000, 5000])
        self.gaps("V", "419.99 420 420.01", [5000, 5000, 4999])
        self.gaps("L", "449.99 450 450.01", [2000, 2000, 1999])
        self.gaps("O", "4989.99 4990 4990.01", [1999, 2000, 2000])
        self.gaps("T", "59.99 60 60.01", [2000, 2000, 1999])
        self.gaps("I", "1349.99 1350 1350.01", [2000, 2000, 1999])
        self.assertEqual(self.groups["I"]["1350"]["carrier"]["amounts"]["contributionDrivers"], ["I", "Vc"])

    def test_purchase_and_backup_linkage(self):
        self.gaps("unitPaidUsd", "37.46 37.49999 37.50 37.50001", [2000, 2000, 2000, 1999])
        row = self.groups["unitPaidUsd"]["37.46"]["shipper"]
        self.assertEqual((row["amounts"]["P"], row["amounts"]["V"]), (37460, 440))
        self.assertEqual(row["constraints"]["alternative"], 2420)
        for changes in (dict(V="470"), dict(V="470", unitPaidUsd="37.46")):
            self.assertEqual(self.trial(**changes)["shipper"]["amounts"]["V"], 470)

    def test_partial_sale(self):
        self.gaps("openUnitUsd", "40.79 40.80 40.81 41 None", [-100, 0, 100, 2000, None])
        m = self.groups["openUnitUsd"]["40.80"]["shipper"]["amounts"]
        self.assertEqual((m["openCartons"], m["openNet"], m["R"]), (100, 4080, 40980))
        with self.assertRaises(ValueError):
            self.trial(openUnitUsd="41", R="41000")

    def test_confirmation_thresholds(self):
        self.gaps("U", "2549.99 2550 2550.01 2560 2569.99 2570 2570.01",
                  [-1, 0, 1, 1000, 1999, 2000, 2000], "autonomous")
        for u, upper in zip(("2549.99", "2550", "2560", "2570"), (239999, 240000, 241000, 242000)):
            self.assertEqual(self.groups["U"][u]["autonomous"]["upperCents"], upper)
        self.assertEqual(self.groups["U"]["2550"]["requiredApprovals"], [])

    def test_authority_grid_only_changes_permission(self):
        grid = self.groups["authority"]
        self.assertEqual(len(grid), 110)
        for r in grid.values():
            self.assertEqual(r["enterprise"], self.base["enterprise"])
            for owner in ("shipper", "carrier"):
                self.assertEqual(r[owner]["economicCents"], self.base[owner]["economicCents"])
        self.gaps("authority", "2560/loose 2560/below2410 2560/at2410 2560/above2410 2570/at2420 2570/tight",
                  [1000, 1, 0, -1, 0, -1], "autonomous")
        self.assertEqual(grid["2570/tight"]["requiredApprovals"], ["carrier"])
        self.assertEqual(grid["2560/above2410"]["requiredApprovals"], [])
        self.assertEqual(grid["2570/manual"]["manualActions"], ["mayQuote"])

    def test_payment_is_excluded(self):
        for r in self.groups["paymentLimitUsd"].values():
            self.assertIs(r["externalPayment"]["mayAutoPay"], False)
            for key in ("shipper", "carrier", "enterprise", "autonomous", "requiredApprovals"):
                self.assertEqual(r[key], self.base[key])
            with self.assertRaises(ValueError):
                study.shipper(self.sample[0]["guaranteed"], dict(self.sample[1], payment=r["externalPayment"]))
        with (study.HERE / "model-inputs.csv").open(encoding="utf-8", newline="") as fh:
            fields = {r["parameter_id"]: r["binding"] for r in csv.DictReader(fh)}
        self.assertEqual(fields["S22.auto"], "shipper.authorization.payment.automaticLimitUsd")
        self.assertIsNone(self.trial(U=None, paymentLimitUsd="10000")["shipper"]["autoCents"])

    def test_unknown_permission_only_blocks_that_layer(self):
        for name, owner, why in [
            ("unknown-confirm", "shipper", "mayConfirm"), ("unknown-U", "shipper", "confirmLimitUsd"),
            ("unknown-quote", "carrier", "mayQuote"), ("unknown-discount", "carrier", "discountUsd"),
        ]:
            r = self.diag[name]
            self.assertEqual(r["enterprise"], self.base["enterprise"])
            self.assertEqual(r["autonomous"]["reasons"], {owner: [why]})
            self.assertEqual(r["autonomous"]["status"], "unknown")
            self.assertIsNone(r["autonomous"]["gapCents"])
            self.assertEqual(r["manualActions"], [])
        self.assertEqual(self.diag["no-actions"]["manualActions"], ["mayConfirm", "mayQuote"])
        self.assertEqual(self.diag["no-actions"]["requiredApprovals"], ["shipper", "carrier"])
        self.assertEqual(self.diag["no-actions"]["autonomous"]["status"], "not_authorized")

    def test_unknown_conditional_and_zero(self):
        for name in ("unknown-budget", "unknown-K", "unknown-S", "unknown-V", "unknown-Vc",
                     "unknown-W", "unknown-A", "unverified-costs", "missing-driver", "empty-infeasible",
                     "unverified-backup", "future-load", "expired-evidence"):
            for layer in study.LAYERS:
                band = self.diag[name][layer]
                self.assertEqual(band["status"], "unknown", name)
                self.assertTrue(band["reasons"])
                self.assertIsNone(band["gapCents"])
        self.assertEqual(self.diag["unknown-budget"]["shipper"]["conditionalCents"], 242000)
        self.assertEqual(self.diag["unknown-Vc"]["carrier"]["conditionalCents"], 239000)
        self.assertIsNone(self.diag["unknown-budget"]["enterprise"]["upperCents"])
        self.assertIsNone(self.diag["unknown-Vc"]["enterprise"]["lowerCents"])
        self.assertEqual(self.trial(K="0")["enterprise"]["upperCents"], 245000)
        self.assertEqual(self.trial(Vc="0")["enterprise"]["lowerCents"], 239000)
        self.assertEqual(self.diag["empty-infeasible"]["carrier"]["excluded"], {"direct-empty": "infeasible"})

    def test_exclusions_and_blocks(self):
        for name, reason in [("no-backup", "infeasible"), ("expired-backup", "expired")]:
            r = self.diag[name]
            self.assertEqual(r["shipper"]["excluded"], {"other-truck": reason})
            self.assertEqual(r["enterprise"]["gapCents"], 5000)
        for name, owner, why in [("expired-terms", "shipper", "expired"), ("inventory", "shipper", "inventory"),
                                 ("driver", "carrier", "driver")]:
            r = self.diag[name]
            self.assertIn(why, r[owner]["blocked"])
            for layer in study.LAYERS:
                self.assertEqual(r[layer]["status"], "infeasible")
                self.assertIsNone(r[layer]["gapCents"])
        self.assertIn("currentPrivateEvidence", self.diag["expired-evidence"]["carrier"]["missing"])

    def test_inapplicable_and_hard_policy(self):
        self.assertEqual(self.diag["no-assist"]["carrier"]["amounts"]["separateLabor"], 0)
        self.assertEqual(self.diag["no-assist"]["shipper"]["amounts"]["A"], 0)
        self.assertNotIn("profit", self.diag["soft-profit"]["shipper"]["constraints"])
        self.assertEqual(self.diag["disabled-policy"]["carrier"], self.base["carrier"])
        for name in ("hardFloorUsd", "marketLowUsd"):
            self.assertEqual(self.groups[name]["None"]["enterprise"]["status"], "unknown")
        r = self.diag["hard-conflict"]
        self.assertEqual((r["carrier"]["economic"], r["carrier"]["authorization"]), ("inside", "forbidden"))
        self.assertEqual(r["enterprise"]["status"], "none")

    def test_same_price_different_versions(self):
        a, b = (self.groups["terms"][f"same-F-{dock}"] for dock in ("reserved", "guaranteed"))
        self.assertEqual(a["shipper"]["amounts"]["F"], b["carrier"]["amounts"]["F"])
        self.assertEqual((a["carrier"]["enterprise"], b["carrier"]["enterprise"]), ("outside", "inside"))
        self.assertEqual(b["shipper"]["authorization"], "approval_required")
        with self.assertRaises(ValueError):
            study.compare(a["shipper"], b["carrier"])
        for key in ("version", "waitCapUsd"):
            x = dict(b["carrier"]["terms"], **{key: a["carrier"]["terms"][key]})
            with self.assertRaises(ValueError):
                study.compare(b["shipper"], study.carrier(x, self.sample[2]))

    def test_transfer_and_real_labor(self):
        cases = self.groups["transfer"]
        for name, price, cost, cash, net, profit, gap in [
            ("lower-price", 65, 75, 2465, 2390, 50, 2000),
            ("base", 75, 75, 2475, 2400, 60, 2000),
            ("higher-price", 85, 75, 2485, 2410, 70, 2000),
            ("higher-cost", 75, 85, 2475, 2390, 50, 1000),
            ("in-costs", 75, 75, 2475, 2400, 60, 2000),
        ]:
            t = cases[name]["transfer"]
            self.assertEqual((t["servicePriceUsd"], t["serviceCostUsd"]), (price, cost))
            self.assertEqual((t["spendUsd"], t["receivedUsd"], t["netAfterLaborUsd"]), (cash, cash, net))
            self.assertEqual((t["contributionUsd"], t["cycleProfitUsd"]), (net - 1050, profit))
            self.assertEqual(cases[name]["enterprise"]["gapCents"], gap)
        self.assertEqual(cases["in-costs"]["carrier"]["constraints"], cases["base"]["carrier"]["constraints"])
        self.assertEqual(cases["in-costs"]["carrier"]["amounts"]["separateLabor"], 0)
        self.assertEqual(cases["higher-cost"]["carrier"]["amounts"]["G"], -10)
        self.assertEqual(cases["higher-price"]["carrier"]["amounts"]["G"], 10)

    def test_final_rounding_only(self):
        with localcontext() as ctx:
            ctx.prec = 6
            row = self.trial(K="50.000001", Vc="1350.000001")
        self.assertEqual(row["shipper"]["constraints"]["alternative"], D("2399.999999"))
        self.assertEqual(row["carrier"]["constraints"]["incremental"], D("2400.000001"))
        self.assertEqual((row["enterprise"]["upperCents"], row["enterprise"]["lowerCents"]), (239999, 240001))
        self.assertEqual(row["enterprise"]["gapCents"], -2)
        for bad in ({"W": "0.001"}, {"K": 50}, {"Vc": "1e3"}):
            with self.assertRaises(ValueError):
                self.trial(**bad)

    def test_isolation_and_purity(self):
        sample, cfg = study.examples(), study.load_config()
        before = deepcopy((sample, cfg))
        x, s, c = study.inputs(sample, cfg, {"K": "51", "Vc": "1300"})
        snapshots = deepcopy((x, s, c))
        study.evaluate(x, s, c)
        self.assertEqual((x, s, c), snapshots)
        self.assertEqual((sample, cfg), before)
        for axis in ("K", "B", "U", "R", "H", "L", "V", "unitPaidUsd", "openUnitUsd"):
            for r in self.groups[axis].values():
                self.assertEqual(r["carrier"], self.base["carrier"], axis)
        for axis in ("S", "Vc", "O", "I", "T", "assistCostUsd", "deductionsUsd", "hardFloorUsd", "marketLowUsd"):
            for r in self.groups[axis].values():
                self.assertEqual(r["shipper"], self.base["shipper"], axis)

    def test_all_rows(self):
        for group in self.groups.values():
            for r in group.values():
                study.validate(r)
                for owner in ("shipper", "carrier"):
                    side = r[owner]
                    self.assertEqual(set(side["sources"]), set(side["constraints"]))
                    self.assertEqual(side["evidenceComplete"], not side["missing"])
                    self.assertEqual(side["payment"], "disabled")
                    self.assertIsNone(side["firstOffer"])
                for k in study.LAYERS:
                    b = r[k]
                    if b["gapCents"] is None:
                        self.assertIn(b["status"], {"unknown", "infeasible", "not_authorized"})
                    else:
                        z = b["upperCents"] - b["lowerCents"]
                        self.assertEqual(b["gapCents"], z)
                        self.assertEqual(b["status"], "point" if not z else "none" if z < 0 else "interval")
                if r["autonomous"]["status"] in ("point", "interval"):
                    self.assertIn(r["enterprise"]["status"], ("point", "interval"))
                    self.assertLessEqual(r["autonomous"]["gapCents"], r["enterprise"]["gapCents"])

    def test_reject_regressions(self):
        for label, group, key, bad in [
            ("30/30", "enterprise", "gapCents", 1),
            ("50/10", "autonomous", "upperCents", 300000),
            ("20/80", "carrier", "payment", "enabled"),
            ("80/20", "shipper", "firstOffer", 2400),
        ]:
            r = deepcopy(self.groups["K-S"][label])
            r[group][key] = bad
            with self.assertRaises(AssertionError):
                study.validate(r)
        row = deepcopy(self.groups["transfer"]["base"])
        row["transfer"]["receivedUsd"] -= 1
        with self.assertRaises(AssertionError):
            study.validate(row)

    def test_replay_and_privacy(self):
        files, summary = study.render(self.cfg)
        self.assertEqual(len(files["rows.jsonl"].splitlines()), summary["count"])
        self.assertEqual(set(summary), {"study", "synthetic", "count", "counts", "configSha256LF", "outputSha256LF"})
        self.assertNotIn("amounts", json.dumps(summary))
        for name, height, width in [("K-S", 9, 9), ("B-Vc", 7, 8), ("authority", 10, 11)]:
            table = list(csv.reader(StringIO(files[name + ".csv"])))
            self.assertEqual(len(table), height + 1)
            self.assertTrue(all(len(r) == width + 1 for r in table))
        with (patch.object(Path, "write_text", side_effect=AssertionError),
              patch.object(Path, "mkdir", side_effect=AssertionError),
              patch.object(study, "LOCAL", study.CONFIG), patch("builtins.print")):
            study.run(check=True)
            with patch.object(study, "SUMMARY", study.CONFIG), self.assertRaises(ValueError):
                study.run(check=True)
            with patch.object(study, "digest", return_value="changed"), self.assertRaises(ValueError):
                study.load_config()


if __name__ == "__main__":
    unittest.main()
