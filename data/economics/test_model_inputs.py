"""Failure cases for the offline mapping. Mutations stay in memory."""
import unittest

import check_model_inputs as check


class ModelMapping(unittest.TestCase):
    def setUp(self):
        self.rows, self.nodes = check.read_maps()

    def change(self, key, **changes):
        for row in self.rows + self.nodes:
            if row.get("parameter_id", row.get("node_id")) == key:
                row.update(changes)
                return
        self.fail(key)

    def rejected(self):
        with self.assertRaises(ValueError):
            check.validate(self.rows, self.nodes)

    def test_complete(self):
        check.validate(self.rows, self.nodes)

    def test_missing_p0(self):
        self.rows = [r for r in self.rows if r["parameter_id"] != "C03.emptyMpg"]
        self.rejected()

    def test_duplicate(self):
        self.rows.append(self.rows[0].copy())
        self.rejected()

    def test_an_invented_dependency_is_not_a_parameter(self):
        self.change("S01.goods", derived_from="S01.invented S02.bought")
        self.rejected()

    def test_source_unit(self):
        self.change("C03.netDiesel", unit="USD/mi")
        self.rejected()

    def test_wrong_dependency_unit(self):
        self.change("S01.goods", derived_from="S01.paid S03.net")
        self.rejected()

    def test_cycle(self):
        self.change("calc.C.incremental", derived_from="calc.C.incremental C01.emptyCost")
        self.rejected()

    def test_cross_owner_dependency(self):
        self.change("calc.C.incremental", derived_from="calc.C.return S03.net")
        with self.assertRaisesRegex(ValueError, "private boundary"):
            check.validate(self.rows, self.nodes)

    def test_private_policy_is_not_a_public_offer(self):
        self.change("C20.discount", visibility="public")
        self.rejected()

    def test_inputs_cannot_bind_other_owner(self):
        self.change("S03.net", binding="carrier.operations.order.outboundNetReceiptsUsd")
        self.rejected()

    def test_do_not_allow_result_as_input(self):
        self.change("S01.goods", d_kind="fact", use_mode="base", derived_from="", operation="")
        self.rejected()

    def test_no_reference_in_baseline(self):
        self.change("C03.light", use_mode="base")
        self.rejected()

    def test_fuel_proxy_cannot_replace_declared_efficiency(self):
        self.change("C01.emptyCost", derived_from="C01.direct C15.company C03.light C03.netDiesel")
        self.rejected()

    def test_no_future_or_evaluation_binding(self):
        self.change("S04.la", binding="evaluation_only.csv")
        self.rejected()

    def test_no_full_sample_statistics(self):
        self.change("C14.linehaul", binding="parameter-ranges.json")
        self.rejected()

    def test_missing_rule(self):
        self.change("S01.paid", exclusion_group="X99")
        self.rejected()

    def test_no_duplicate_cost_component(self):
        self.change("calc.C.incremental", derived_from="calc.C.return calc.C.return")
        self.rejected()

    def test_missing_is_not_absent_or_zero(self):
        self.assertEqual(check.state_action("unknown", True), "pause")
        self.assertEqual(check.state_action("zero", True, "单据确认该项为零"), "use_zero")
        self.assertEqual(check.state_action("absent", True, "已核实备选不存在"), "remove_option")
        self.assertEqual(check.state_action("not_applicable", False, "本单未选协助"), "skip")
        with self.assertRaises(ValueError):
            check.state_action("not_applicable", True, "本项实际必需")
        with self.assertRaises(ValueError):
            check.state_action("zero", True)

    def test_no_unmarked_fuel_source(self):
        self.change("C03.loadedMpg", evidence_gate="fact")
        self.rejected()

    def test_no_missing_handling_total(self):
        self.change("S08.handling", use_mode="deferred")
        self.rejected()

    def test_no_forced_assist_on_unselected_service(self):
        self.change("C09.quoteAssist", use_mode="base")
        self.rejected()

    def test_cap_cannot_be_replaced_by_total(self):
        self.change("calc.S.max", derived_from="public.base public.assistFee public.maximum")
        self.rejected()

    def test_no_credit_for_unknown_revenue(self):
        self.assertEqual(check.state_action("unknown", True, "未锁货无有效买盘"), "pause")

    def test_no_rerouting_internal_inputs(self):
        self.change("C03.netDiesel", binding="carrier.operations.order.loadedMpg")
        self.rejected()

    def test_reject_partial_private_projection(self):
        check.validate(self.rows, self.nodes)
        for owner in ("shipper", "carrier"):
            view = check.projection(self.rows, self.nodes, owner)
            self.assertEqual({v["owner"] for v in view.values()}, {owner, "public"})
            for row in view.values():
                self.assertTrue(set(row["derived_from"].split()) <= view.keys())


if __name__ == "__main__":
    unittest.main()
