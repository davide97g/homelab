"""When a call ends on its own: python3 -m unittest test_line"""

import json
import tempfile
import unittest
from pathlib import Path

import line

WAITS = {"quiet_seconds": 30, "question_seconds": 120, "work_seconds": 600}


def ends(events, until=2000, waits=WAITS):
    """The second the call ends. events: {second: ("user"|"claude", words) | (start, stop) of work}"""
    quiet = line.Quiet(0)
    for now in range(1, until):
        who, words = events.get(now, (None, None))
        if who == "user":
            quiet.heard(now)
        elif who == "claude":
            quiet.answered(words, now)
        if quiet.over(now, waits, working=any(a <= now < b for a, b in events.get("work", ()))):
            return now
    return None


class QuietTest(unittest.TestCase):
    def test_nobody_speaks(self):
        self.assertEqual(ends({}), 30)

    def test_after_the_answer(self):
        self.assertEqual(ends({5: ("user", "x"), 10: ("claude", "Cinquantaquattro.")}), 40)

    def test_waits_for_the_answer_to_a_question(self):
        self.assertEqual(ends({10: ("claude", "Quale dei due?")}), 130)

    def test_the_tv_does_not_keep_it_open(self):
        tv = {s: ("user", "film") for s in range(12, 1900, 3)}
        self.assertEqual(ends({10: ("claude", "Fatto."), **tv}), 70)

    def test_davide_speaks_at_the_last_second(self):
        self.assertEqual(ends({10: ("claude", "Fatto."), 39: ("user", "e poi"), 50: ("claude", "Sì.")}), 80)

    def test_stays_while_working(self):
        self.assertEqual(ends({10: ("claude", "Ci penso io."), "work": [(12, 300)], 303: ("claude", "Fatto.")}), 333)

    def test_work_that_never_ends(self):
        self.assertEqual(ends({10: ("claude", "Ci penso io."), "work": [(12, 1900)]}), 611)

    def test_work_that_never_ends_with_the_tv_on(self):
        tv = {s: ("user", "film") for s in range(12, 1900, 3)}
        self.assertEqual(ends({10: ("claude", "Ci penso io."), "work": [(12, 1900)], **tv}), 611)


class SettingsTest(unittest.TestCase):
    def read(self, text):
        with tempfile.TemporaryDirectory() as folder:
            line.STATE = Path(folder)
            (line.STATE / "settings.json").write_text(text)
            return line.settings()

    def test_one_changed(self):
        self.assertEqual(self.read('{"quiet_seconds": 60}'), {**line.SETTINGS, "quiet_seconds": 60})

    def test_nonsense_keeps_the_defaults(self):
        for text in ("", "[]", "{", json.dumps({"quiet_seconds": 0, "work_seconds": "ten"})):
            self.assertEqual(self.read(text), line.SETTINGS)


if __name__ == "__main__":
    unittest.main()
