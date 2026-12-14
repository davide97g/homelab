import { instant } from "../prom/client.js";
import type { BackupJob, DiskHealth, Health, SitesSummary } from "../wire.js";

// The "is everything safe" half of the overview: disks, backups, public sites.
// All three read series that already exist for alerting, so the hub and
// Alertmanager judge with the same numbers.

/** SMART per disk, from smartctl-exporter (both machines). Empty when the
 *  exporter is not reporting, which the card shows as "SMART not reporting"
 *  rather than as healthy. */
export async function collectDisks(instance: "homelab" | "nas"): Promise<DiskHealth[]> {
  const i = `instance="${instance}"`;
  const [status, temp, wear, sectors, info] = await Promise.all([
    instant(`smartctl_device_smart_status{${i}}`),
    instant(`smartctl_device_temperature{${i},temperature_type="current"}`),
    instant(`smartctl_device_percentage_used{${i}}`),
    instant(
      `sum by (device) (smartctl_device_attribute{${i},attribute_value_type="raw",` +
        `attribute_name=~"Reallocated_Sector_Ct|Current_Pending_Sector|Offline_Uncorrectable"})`,
    ),
    instant(`smartctl_device{${i}}`),
  ]);

  const devices = new Set<string>();
  for (const rows of [status, temp, info]) for (const r of rows) if (r.labels.device) devices.add(r.labels.device);

  const pick = (rows: typeof status, device: string) => {
    const v = rows.find((r) => r.labels.device === device)?.value;
    return v === undefined || !Number.isFinite(v) ? null : v;
  };

  return [...devices].sort().map((device) => {
    const s = pick(status, device);
    const tempC = pick(temp, device);
    const wearPercent = pick(wear, device);
    const badSectors = pick(sectors, device);
    const passed = s === null ? null : s === 1;

    let health: Health = passed === null ? "unknown" : "ok";
    if ((tempC ?? 0) >= 55 || (wearPercent ?? 0) >= 80 || (badSectors ?? 0) > 0) health = "warn";
    if (passed === false || (tempC ?? 0) >= 65 || (wearPercent ?? 0) >= 100) health = "bad";

    return {
      device,
      model: info.find((r) => r.labels.device === device)?.labels.model_name ?? null,
      passed,
      tempC,
      wearPercent,
      badSectors,
      health,
    };
  });
}

/** Last success per job, judged against how often each one runs: the two
 *  backups nightly, the restore drill weekly. Same limits as the alert rules
 *  (BackupStale, NasBackupStale, RestoreDrillStale). */
const JOBS: { id: BackupJob["id"]; label: string; metric: string; warnS: number; badS: number }[] = [
  { id: "box", label: "Box to NAS", metric: "homelab_backup", warnS: 30 * 3600, badS: 54 * 3600 },
  { id: "nas", label: "NAS to box", metric: "homelab_nas_backup", warnS: 30 * 3600, badS: 54 * 3600 },
  { id: "drill", label: "Restore drill", metric: "homelab_restore_drill", warnS: 8 * 86400, badS: 15 * 86400 },
];

export async function collectBackups(): Promise<BackupJob[]> {
  const now = Date.now() / 1000;
  return Promise.all(
    JOBS.map(async (job) => {
      const [success, exit] = await Promise.all([
        instant(`${job.metric}_last_success_timestamp_seconds{instance="homelab"}`),
        instant(`${job.metric}_last_exit_code{instance="homelab"}`),
      ]);
      const ts = success[0]?.value ?? null;
      const code = exit[0]?.value ?? null;
      const age = ts === null ? null : now - ts;

      let health: Health = age === null ? "unknown" : "ok";
      if (code !== null && code !== 0) health = "warn";
      if (age !== null && age > job.warnS) health = "warn";
      if (age !== null && age > job.badS) health = "bad";

      return {
        id: job.id,
        label: job.label,
        lastSuccess: ts === null ? null : new Date(ts * 1000).toISOString(),
        lastRunOk: code === null ? null : code === 0,
        health,
      };
    }),
  );
}

export async function collectSites(): Promise<SitesSummary | null> {
  const rows = await instant(`probe_success{job="blackbox-public"}`);
  if (rows.length === 0) return null;
  const down = rows
    .filter((r) => r.value !== 1)
    .map((r) => r.labels.service ?? r.labels.instance ?? "?")
    .sort();
  return { total: rows.length, up: rows.length - down.length, down };
}
