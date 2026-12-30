"""python3 -m unittest test_home"""

import os
import tempfile
import time
import unittest
from datetime import datetime
from pathlib import Path
from unittest import mock

os.environ["HOME_STATE"] = tempfile.mkdtemp() + "/home.json"
import home

DAIKIN = {
    "common/basic_info": "ret=OK,name=%53%74%75%64%69%6f",
    "aircon/get_control_info": "ret=OK,pow=0,mode=2,stemp=M,shum=0,dt1=25.0,dt3=26.0,dt4=21.0,dh4=0,f_rate=A,f_dir=0",
    "aircon/get_sensor_info": "ret=OK,htemp=18.0",
}


class HomeTest(unittest.TestCase):
    def setUp(self):
        home.STATE = Path(tempfile.mkdtemp()) / "home.json"
        self.home = home.Home()
        self.home.data["settings"]["night"] = ["00:00", "00:00"]  # never

    def said(self):
        return [n["text"] for n in self.home.pending()]

    def test_timer_rings_once_and_survives_a_restart(self):
        self.assertTrue(self.home.call("timer", {"secondi": 60, "nome": "pasta"})["ok"])
        again = home.Home()
        again.data["settings"]["night"] = ["00:00", "00:00"]
        again.due(time.time() + 59)
        self.assertEqual(again.pending(), [])
        again.due(time.time() + 61)
        again.due(time.time() + 62)
        self.assertEqual([n["text"] for n in again.pending()], ["Il timer pasta è finito."])
        again.told(again.pending()[0]["id"])
        self.assertEqual(again.pending(), [])

    def test_refuses_the_past_and_nonsense(self):
        for name, args in (("promemoria", {"quando": "2020-01-01T10:00", "testo": "x"}), ("timer", {"secondi": 1}),
                           ("promemoria", {"quando": "domani", "testo": "x"}), ("timer", {}), ("altro", {})):
            self.assertFalse(self.home.call(name, args)["ok"], (name, args))

    def test_weekdays_skip_the_weekend_and_keep_the_hour(self):
        friday = datetime(2027, 3, 26, 7, 30).timestamp()  # the clocks change that Sunday
        self.assertEqual(datetime.fromtimestamp(home.next_time(friday, "giorni feriali", friday)), datetime(2027, 3, 29, 7, 30))
        self.assertIsNone(home.next_time(friday, "mai", friday))

    def test_adopts_the_timers_of_the_voice(self):
        began = time.time() - 60
        said = time.strftime("%H:%M:%S", time.localtime(began + 10))
        answer = {"timer": [{"detto": said, "secondi": 600, "nome": "pasta"}]}
        with mock.patch.object(home, "ask_claude", return_value=answer):
            self.assertEqual(len(self.home.adopt(began, [])["timer"]), 1)
            self.assertEqual(self.home.adopt(began, [])["timer"], [])  # already here
        self.assertAlmostEqual(self.home.data["reminders"]["1"]["at"], began + 610, delta=2)
        answer["timer"][0]["secondi"] = 5  # rang during the call
        with mock.patch.object(home, "ask_claude", return_value=answer), \
                mock.patch.object(home.time, "time", return_value=began + 200):
            self.assertEqual(self.home.adopt(began, [])["timer"], [])

    def test_old_news_is_dropped(self):
        self.home.say("vecchio", hours=0)
        self.assertEqual(self.said(), [])

    def test_night(self):
        for hour, night in ((22, False), (23, True), (3, True), (8, False)):
            self.assertEqual(home.is_night(["23:00", "08:00"], datetime(2027, 1, 1, hour)), night)

    def test_night_is_changed_from_the_page(self):
        self.home.set_night(["22:30", "07:15"])
        self.assertEqual(home.Home().data["settings"]["night"], ["22:30", "07:15"])
        for bad in (None, ["22:30"], ["24:00", "08:00"], ["22:30", 8]):
            with self.assertRaises(ValueError):
                self.home.set_night(bad)

    def test_night_holds_alerts_not_timers(self):
        self.home.data["settings"]["night"] = ["00:00", "24:00"]
        self.home.say("avviso")
        self.home.say("timer", wait=False)
        self.assertEqual(self.said(), ["timer"])

    def test_alerts(self):
        def alert(name, **labels):
            return {"fingerprint": name + str(labels), "labels": {"alertname": name, **labels}}
        old, new = alert("BackupStale"), alert("PublicSiteDown", service="Cinema")
        with mock.patch.object(home, "fetch") as fetch:
            for fetch.return_value in ([old], [old, new, alert("Watchdog")], [old, new], [old], [old, new]):
                self.home.alerts()
        self.assertEqual(self.said(), ["Il sito Cinema non risponde."])

    def test_downloads_are_grouped(self):
        def rows(*dates):
            return {"records": [{"date": d, "sourceTitle": "x", "series": {"title": "Monster"}} for d in dates]}
        self.home.keys = {"radarr": "k", "sonarr": "k"}
        nothing = {"records": []}
        with mock.patch.object(home, "fetch") as fetch:
            fetch.side_effect = [nothing, rows("1"), nothing, rows("3", "2", "1"), nothing, rows("3", "2", "1")]
            self.home.downloads()
            self.home.downloads()
            self.assertEqual(self.said(), [])
            with mock.patch.object(home.time, "time", return_value=time.time() + 200):
                self.home.downloads()
        self.assertEqual(self.said(), ["Sono arrivati 2 episodi di Monster."])

    def morning(self, hour, alerts=(), fetch=None):
        def answers(url, body=None, headers=None, timeout=10):
            if "weather" in url:
                return {"today": {"condition": "rainy", "temperature": 8.6, "templow": 2.2}}
            if "todo" in url:
                return {"items": [{"summary": "latte", "status": "needs_action"}]}
            return [{"fingerprint": a, "labels": {"alertname": a}} for a in alerts]

        class At(datetime):
            @classmethod
            def now(cls, tz=None):
                return cls.combine(datetime.now().date(), datetime.min.time()).replace(hour=hour)
        with mock.patch.object(home, "fetch", side_effect=fetch or answers), mock.patch.object(home, "datetime", At):
            return self.home.morning()

    def test_briefing_once_in_the_morning_only(self):
        for hour in (3, 12, 20):
            self.assertIsNone(self.morning(hour)["text"], hour)
        text = self.morning(8)["text"]
        for words in ("Buongiorno Davide.", "Oggi pioggia, tra 2 e 9 gradi.", "Nessun problema sul server.", "una cosa"):
            self.assertIn(words, text)
        self.assertTrue(self.morning(8)["text"])  # the call ended before it was said
        self.home.morning_told([])
        self.assertIsNone(self.morning(8)["text"])

    def test_briefing_takes_the_news_of_the_night_but_not_questions(self):
        self.home.data["settings"]["night"] = ["00:00", "24:00"]
        self.home.say("È arrivato Dune.")
        self.home.say("Lo pubblico?", then="call")
        found = self.morning(7)
        self.assertIn("Stanotte: È arrivato Dune.", found["text"])
        self.assertNotIn("pubblico", found["text"])
        self.home.morning_told(found["ids"])
        self.assertEqual([n["text"] for n in self.home.data["notices"]], ["Lo pubblico?"])

    def test_briefing_says_a_problem_once(self):
        self.home.say(home.ALERTS["BackupFailed"])
        text = self.morning(8, ["BackupFailed", "NasDown", "Watchdog"])["text"]
        self.assertEqual(text.count(home.ALERTS["BackupFailed"]), 1)
        self.assertIn(home.ALERTS["NasDown"], text)
        self.assertNotIn("Nessun problema", text)

    def test_briefing_never_guesses(self):
        text = self.morning(8, fetch=OSError("down"))["text"]
        self.assertIn("Buongiorno", text)
        self.assertNotIn("Nessun problema", text)
        self.assertNotIn("gradi", text)

    def test_climate(self):
        asked = []

        def unit(host, path, **params):
            asked.append((path, params))
            return dict(p.split("=", 1) for p in DAIKIN.get(path, "ret=OK").split(","))
        self.home.data["settings"]["climate_hosts"] = ["a"]
        with mock.patch.object(home.Home, "_daikin", side_effect=unit):
            self.assertEqual(self.home.call("clima", {})["climatizzatori"][0]["stanza"], "Studio")
            self.assertFalse(self.home.call("clima", {"acceso": True})["ok"])  # which room?
            self.assertFalse(self.home.call("clima", {"stanza": "Studio", "gradi": 50, "modo": "caldo"})["ok"])
            self.assertFalse([p for p, _ in asked if "set" in p])
            self.assertTrue(self.home.call("clima", {"stanza": "studio", "acceso": True, "modo": "caldo"})["ok"])
        self.assertEqual(next(q for p, q in asked if "set" in p),
                         {"pow": "1", "mode": "4", "stemp": "21.0", "shum": "0", "f_rate": "A", "f_dir": "0"})

    def test_cues(self):
        self.assertEqual(home.cues("1\r\n00:01:02,5 --> 00:01:03,0\r\n<i>Ciao</i>\r\nmondo\r\n\r\n2\n01:00:00,0 --> x\n{\\an8}Sì\n"),
                         ["[0:01:02] Ciao mondo", "[1:00:00] Sì"])


if __name__ == "__main__":
    unittest.main()
