"""When a call ends on its own: python3 -m unittest test_line"""

import contextlib
import io
import json
import re
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

import hook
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


class BriefingTest(unittest.TestCase):
    def test_waits_for_the_room(self):
        for age, silent, spoken, busy, free in (
                (1, 1, False, False, False), (2, 2, False, False, True),   # nobody talks
                (10, 0.2, False, False, False), (16, 0.2, False, False, True),  # the TV is on
                (10, 2, True, False, False), (20, 5, True, False, True),   # he asked first
                (20, 9, True, True, False)):                               # and is being answered
            self.assertEqual(line.room_is_free(age, silent, spoken, busy), free, (age, silent, spoken, busy))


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


class MessageTest(unittest.TestCase):
    def test_never_carries_the_question(self):
        text = line.message("In Prova il titolo è cambiato. Il controllo è passato. Lo pubblico?")
        self.assertIn("Il controllo è passato.", text)
        self.assertNotIn("pubblic", text)
        self.assertNotIn("pubblic", line.message("Lo pubblico?"))


class HookTest(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        line.STATE = hook.STATE = Path(self.folder.name)
        (hook.STATE / "calls").mkdir()
        self.now = time.time()

    def call(self, minutes_ago, title):
        at = self.now - minutes_ago * 60
        (hook.STATE / "calls" / time.strftime("%Y%m%d-%H%M%S.json", time.localtime(at))).write_text(
            json.dumps({"began": at - 30, "ended": at, "title": title, "summary": "s", "words": []}))

    def prompt(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            hook.on_prompt()
        return out.getvalue()

    def test_last_five_of_the_last_hour_newest_first(self):
        for ago in (90, 50, 40, 30, 20, 10, 3):
            self.call(ago, f"C{ago}")
        text = self.prompt()
        self.assertEqual([w for w in re.findall(r"C\d+", text)], ["C3", "C10", "C20", "C30", "C40"])
        self.assertNotIn("C90", text)

    def test_once_per_call(self):
        self.call(3, "Torta")
        (hook.STATE / "live").write_text("1")
        self.assertIn("Torta", self.prompt())
        self.assertNotIn("Torta", self.prompt())
        (hook.STATE / "live").write_text("2")
        self.assertIn("Torta", self.prompt())

    def test_the_session_learns_the_briefing_once(self):
        (hook.STATE / "morning").write_text("Oggi sole.")
        self.assertIn("Oggi sole.", self.prompt())
        self.assertNotIn("Oggi sole.", self.prompt())

    def test_speaks_only_when_the_call_is_over(self):
        with mock.patch.object(hook, "brain") as brain:
            (hook.STATE / "live").write_text("1")
            hook.on_stop({"last_assistant_message": "Fatto."})
            self.assertEqual((hook.STATE / "unsaid").read_text(), "Fatto.")
            (hook.STATE / "live").unlink()
            hook.on_stop({"last_assistant_message": "[muto] aspetto l'altro"})
            hook.on_stop({})
            brain.assert_not_called()
            hook.on_stop({"last_assistant_message": "**Fatto**, vedi `x`. Lo pubblico?"})
        brain.assert_called_once_with("/notices/add", {"text": "Fatto, vedi x. Lo pubblico?", "then": "call", "wait": True})


if __name__ == "__main__":
    unittest.main()
