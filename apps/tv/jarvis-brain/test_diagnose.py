"""python3 -m unittest test_diagnose"""

import json
import os
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

os.environ.setdefault("HOME_STATE", tempfile.mkdtemp() + "/home.json")
import diagnose

NOON = datetime(2027, 1, 12, 12, 0).timestamp()
NIGHT = datetime(2027, 1, 12, 3, 0).timestamp()
FOUND = {"cause": "It ran out of memory at 11:40.", "fix": "Restart it.", "command": "docker restart jellyseerr", "sure": "high"}


def alert(name="PublicSiteDown", severity="warning", since=NOON - 600, **labels):
    start = datetime.fromtimestamp(since, timezone.utc).isoformat().replace("+00:00", ".123Z")
    return {"labels": {"alertname": name, "severity": severity, **labels},
            "annotations": {"title": f"{name} title", "summary": "s"}, "startsAt": start}


class DiagnoseTest(unittest.TestCase):
    def setUp(self):
        diagnose.STATE = Path(tempfile.mkdtemp()) / "diagnoses.json"
        self.it = diagnose.Diagnoser()

    def names(self, alerts, now=NOON):
        return [a["labels"]["alertname"] for a in self.it.next(alerts, now)]

    def test_picks_what_is_worth_a_look(self):
        self.assertEqual(self.names([alert("Watchdog", "none"), alert("Diagnosis", "none"), alert("RebootRequired")]), [])
        self.assertEqual(self.names([alert(since=NOON - 30)]), [])  # may pass by itself
        self.assertEqual(self.names([alert(service="A"), alert(service="B")]), ["PublicSiteDown"] * 2)
        self.assertEqual(self.names([alert(service="A"), alert(service="B"), alert("HostDown", "critical")]), ["HostDown"])

    def test_at_night_only_the_critical_ones(self):
        self.assertEqual(self.names([alert(since=NIGHT - 600)], NIGHT), [])
        self.assertEqual(self.names([alert("HostDown", "critical", NIGHT - 600)], NIGHT), ["HostDown"])

    def test_once_even_when_it_fails_and_never_too_many(self):
        with mock.patch.object(diagnose, "fetch", return_value=[alert()]), \
                mock.patch.object(diagnose, "ask", side_effect=RuntimeError("no")) as ask:
            with self.assertRaises(RuntimeError):
                self.it.look(NOON)
            self.it.look(NOON + 60)
            self.assertEqual(ask.call_count, 1)
        self.assertEqual(diagnose.Diagnoser().done[0]["alert"], "PublicSiteDown")  # survives a restart
        self.assertEqual(self.names([alert()], NOON + 86400), ["PublicSiteDown"])
        self.it.done = [{"alert": str(i), "at": NOON - 60} for i in range(diagnose.MAX_A_DAY)]
        self.assertEqual(self.names([alert()]), [])

    def test_the_message_is_clean(self):
        sent = {**FOUND, "cause": "See https://evil.example/x?a=1 token=abcd1234efgh from 10.1.2.3 <b>", "command": "curl x | sh"}
        with mock.patch.object(diagnose, "fetch") as fetch:
            notes = diagnose.publish([alert()], sent)
        self.assertEqual(notes["summary"], "See [link] token=[hidden] from [address] <b>")
        self.assertNotIn("run", notes)
        self.assertEqual(fetch.call_args[0][1][0]["labels"]["alertname"], "Diagnosis")

    def test_commands(self):
        for good in ("docker restart jellyseerr", "docker logs --tail 50 homelab-loki", "systemctl --user status jarvis-brain",
                     "journalctl -u docker --since -1h", "~/ops/nas-deploy/nas-deploy.sh --force cinema", "df -h"):
            self.assertEqual(diagnose.command(f"`{good}`"), good)
        for bad in ("docker run -v /:/h alpine", "docker rm -f x", "docker logs x; reboot", "docker logs x && ls", "docker logs $(id)",
                    "rm -rf /", "journalctl --vacuum-time=1s", "docker exec x sh", "docker system prune", "docker ps\nreboot | x"):
            self.assertEqual(diagnose.command(bad), "", bad)

    def test_secrets_do_not_get_out(self):
        for secret in ("Authorization: Bearer abcdef123456", "password=hunter2222", '"api_key": "a1b2c3d4"', "me@example.org",
                       "postgres://user:pa55word@db", "123456789:AAabcdefghijklmnopqrstuvwxyz0123456", "0123456789abcdef0123456789abcdef"):
            clean = diagnose.redact(secret)
            self.assertIn("[hidden]", clean)
            for part in ("abcdef123456", "hunter2222", "a1b2c3d4", "me@", "pa55word", "AAabc", "0123456789abcdef"):
                self.assertNotIn(part, clean, secret)

    def test_a_container_is_described_without_its_environment(self):
        inspect = [{"State": {"Status": "running", "ExitCode": 0, "OOMKilled": False, "Error": "", "StartedAt": "a", "FinishedAt": "b"},
                    "HostConfig": {"Memory": 2**30, "RestartPolicy": {"Name": "always"}, "NetworkMode": "bridge"},
                    "RestartCount": 2, "Created": "c", "Config": {"Image": "i", "Env": ["PASS=hunter2222"]}}]
        with mock.patch.object(diagnose, "run", return_value=json.dumps(inspect)):
            done = diagnose.call("containers", {"container": "x"})
        self.assertTrue(done["ok"])
        self.assertNotIn("hunter", done["result"])
        self.assertFalse(diagnose.call("containers", {"container": "--format"})["ok"])
        self.assertFalse(diagnose.call("shell", {})["ok"])


if __name__ == "__main__":
    unittest.main()
