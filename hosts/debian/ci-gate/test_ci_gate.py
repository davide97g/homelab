"""python3 -m unittest test_ci_gate"""
import importlib.util
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("gate", Path(__file__).with_name("ci-gate.py"))
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)


class GateTest(unittest.TestCase):
    def test_decide(self):
        ok, bad = ({"status": "completed", "conclusion": c} for c in ("success", "failure"))
        running = {"status": "in_progress", "conclusion": None}
        for run, covers, age, want in ((ok, True, 5, 0), (bad, True, 5, 1), (bad, True, 9999, 1), (running, True, 60, 75),
                                       (ok, False, 60, 75), (bad, False, 60, 75), (None, False, 60, 75), (None, False, 9999, 0)):
            self.assertEqual(gate.decide(run, covers, age), want, (run, covers, age))


if __name__ == "__main__":
    unittest.main()
