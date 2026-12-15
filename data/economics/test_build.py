"""Offline tests. No network, application imports or writes to project inputs."""
import copy
import csv
import io
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from decimal import Decimal

import build


class ResearchChecks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog, cls.sources = build.inputs()
        cls.output = build.produce(cls.catalog, cls.sources)
        cls.rows = list(csv.DictReader(io.StringIO(cls.output["parameters.csv"])))

    def invalid(self, **patch):
        catalog = copy.deepcopy(self.catalog)
        catalog[0].update(patch)
        with self.assertRaises(ValueError):
            build.produce(catalog, self.sources)

    def test_identifiers_and_factor(self):
        self.invalid(parameter_id="ZZ99.fake")
        with self.assertRaises(ValueError):
            build.produce(self.catalog + self.catalog[:1], self.sources)

    def test_provenance_and_unit(self):
        self.invalid(source_id="invented")
        self.invalid(unit="USD/tonne")
        sources = copy.deepcopy(self.sources)
        sources["wa"]["url"] = None
        with self.assertRaises(ValueError):
            build.produce(self.catalog, sources)

    def test_future_and_publication(self):
        for when in ("2026-06-29", "2027-01-01", "2026-02-30"):
            sources = copy.deepcopy(self.sources)
            sources["mr"]["publication_date"] = when
            with self.assertRaises(ValueError):
                build.produce(self.catalog, sources)

    def test_misclassification_and_duplicate_cost_rule(self):
        self.invalid(source_class="D")
        self.invalid(rule="X99")

    def test_no_evaluation_or_other_input(self):
        for path in ("data/decision/04_agent/evaluation_only.csv", "data/research/gala/weekly.csv",
                     "data/integrated/yakima_la.json", "../outside", "data/scenarios/gala-jan/order.json"):
            sources = copy.deepcopy(self.sources)
            sources["wa"]["file"] = path
            with self.assertRaises(ValueError):
                build.produce(self.catalog, sources)

    def test_unavailable_and_internal(self):
        for row in self.rows:
            if row["source_class"] in ("D", "E"):
                self.assertTrue(all(row[k] == "null" for k in build.STATS))
                self.assertEqual(row["value_status"], "synthetic_required" if row["source_class"] == "D" else "unknown")
                self.assertEqual(row["sample_size"], "null")

    def test_quantile_exact_and_singleton(self):
        self.assertEqual(build.quantile([Decimal("27.675"), Decimal("28")], 50), Decimal("27.8375"))
        for row in self.rows:
            if row["value_status"] == "point":
                self.assertEqual(row["lower_reference"], "null")
                self.assertEqual(row["upper_reference"], "null")

    def test_consistency_and_reproducibility(self):
        self.assertEqual(self.output, build.produce(self.catalog, self.sources))
        counts = json.loads(self.output["quality.json"])
        self.assertEqual(len(self.rows), counts["parameters"])
        self.assertEqual(len({row["factor_id"] for row in self.rows}), 44)
        self.assertTrue(all(r["historical_usage"] != "online" for r in self.rows))

    def test_changed_output_rejected_without_repair(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name, text in self.output.items():
                (root / name).write_text(text, encoding="utf-8")
            build.verify(self.output, root)
            for name, text in self.output.items():
                path = root / name
                path.write_text(text + "!", encoding="utf-8")
                with self.assertRaisesRegex(ValueError, name):
                    build.verify(self.output, root)
                self.assertEqual(path.read_text(encoding="utf-8"), text + "!")
                path.write_text(text, encoding="utf-8")

    def test_invalid_values_and_hidden_assumptions(self):
        for val in ["NaN", "INF", -1]:
            with self.assertRaises(ValueError):
                build.number(val)
        with self.assertRaises(ValueError):
            build.summarize([Decimal("101")], "pct")
        for src, key, raw in [("bruise", "bruised", "@assumptions.demo_la"),
                              ("parts", "fuel", "2.5"), ("ufS", "charge", "-1")]:
            sources = copy.deepcopy(self.sources)
            sources[src]["raw_values"][key]["raw"] = raw
            with self.assertRaises(ValueError):
                build.produce(self.catalog, sources)

    def test_seven_day_window_has_its_own_coverage(self):
        report = json.loads(self.output["quality.json"])["market"]["change"]
        change = next(r for r in self.rows if r["parameter_id"] == "S05.move")
        self.assertEqual(change["observation_date"], report["first_pair_end"] + "/" + report["last_pair_end"])
        self.assertLessEqual(report["last_pair_end"], report["through"])
        self.assertEqual(int(change["sample_size"]) + report["without_exact_prior_week"], report["selected"])

    def test_time_and_direction(self):
        market = self.sources["freight"]
        rows = build.read_csv(build.ROOT / market["file"])
        expected = [r for r in rows if r["lane"] == "return"]
        self.assertEqual(len(build.market("freight", market, "low_usd", rows, {})), len(expected))
        with self.assertRaises(ValueError):
            build.market("freight", market, "low_usd", rows + expected[:1], {})
        wrong = copy.deepcopy(expected)
        wrong[0]["reference_usd"] = "0"
        with self.assertRaises(ValueError):
            build.market("freight", market, "low_usd", wrong, {})


if __name__ == "__main__":
    unittest.main()
