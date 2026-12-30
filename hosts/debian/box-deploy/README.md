# Box deploy: push to main, the box updates its own services

What runs on the mini PC outside Docker used to be copied by hand with each `install.sh`, so the
box and the repo could drift apart unseen. Every 5 minutes `box-deploy.sh` compares the installed
files with `main`.

| | Apps |
|---|---|
| Installed by the loop | `jarvis-brain`, `jarvis-line`, `echo-control`, `echo-metrics`, `host-metrics` |
| Only compared | `backup`, `nas-backup`, `restore-drill`, `nas-sync`, `nas-deploy`, `box-deploy` |

- It waits for the `box` workflow on GitHub (`hosts/debian/ci-gate`), then runs the app's tests again on the box.
- JARVIS is never restarted during a call or while Claude is working: it tries again 5 minutes later.
- If the new version does not answer, the old files go back and `BoxDeployFailed` fires. It is tried
  again when that folder changes on `main`.
- An edit made by hand on the box is overwritten. The replaced files are in `~/ops/box-deploy/replaced/<app>`.
- `BoxScriptsDrift` says when something has not matched `main` for a day.

```sh
ssh homelab '~/ops/box-deploy/box-deploy.sh --status'
ssh homelab 'journalctl --user -u homelab-box-deploy -n 40'
```
