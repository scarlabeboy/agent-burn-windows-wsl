import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadDeviceFiles, loadDeviceUsage } from "./api";
import { cacheReport, keepDeviceDays, setDeviceDays } from "./archive";
import { deviceData, deviceOf, deviceSource, type Device, type DeviceCopy } from "./devices";
import type { DayStore } from "./dailyArchive";
import { loadedAtOf, reportOf } from "./sourceState";
import type { SourceState, UsageReport } from "./types";

/** A source with days kept but no report saved: its days still count. */
const EMPTY_REPORT: UsageReport = { agents: [], daily: [], models: [], totals: { totalCost: 0, totalTokens: 0 } };

/** Its own sources first (Windows, then each WSL distribution), as on this computer. */
const bySource = (a: string, b: string) =>
  Number(a.includes(":wsl:")) - Number(b.includes(":wsl:")) || a.localeCompare(b);

type Read =
  | {
      ok: true;
      states: Record<string, SourceState>;
      ids: string[];
      copiedAt: number | null;
      /** Another computer's days, kept in memory once the read is known to be the current one. */
      days?: Record<string, DayStore>;
    }
  | { ok: false; problem: string };

/** One read of a device: another AI Usage Radar's files, or a scan of a Hermes copy. */
async function readDevice(device: Device, offline: boolean): Promise<Read> {
  try {
    if (device.kind === "hermes") {
      const id = deviceSource(device.id);
      const { report, copiedAt } = await loadDeviceUsage(device.folder, offline);
      return { ok: true, states: { [id]: { status: "ready", report, loadedAt: Date.now() } }, ids: [id], copiedAt };
    }
    const data = deviceData(device.id, await loadDeviceFiles(device.folder));
    const ids = [...new Set([...Object.keys(data.reports), ...Object.keys(data.days)])].sort(bySource);
    const states: Record<string, SourceState> = {};
    for (const id of ids) {
      const cached = data.reports[id as `device:${string}`];
      states[id] = { status: "ready", report: cached?.report ?? EMPTY_REPORT, loadedAt: cached?.loadedAt ?? data.copiedAt ?? 0 };
    }
    return { ok: true, states, ids, copiedAt: data.copiedAt, days: data.days };
  } catch (error) {
    return { ok: false, problem: String(error) };
  }
}

/**
 * The figures of the other devices (Settings › Other devices), read at launch, when the devices
 * change and at each refresh. Another computer's figures stay in memory; a Hermes scan joins the
 * archive like this computer's sources, so its days stay when its copy is replaced.
 * `tick` changes with each automatic refresh; `reload` is the manual one.
 */
export function useDeviceReports({
  devices,
  offline,
  archiveReady,
  tick,
}: {
  devices: Device[];
  offline: boolean;
  archiveReady: boolean;
  tick: number;
}): {
  states: Record<string, SourceState>;
  /** The sources found for each device, in the order of the side bar. */
  ids: Record<string, string[]>;
  copies: Record<string, DeviceCopy>;
  reload: () => void;
} {
  const [states, setStates] = useState<Record<string, SourceState>>({});
  const [ids, setIds] = useState<Record<string, string[]>>({});
  const [copies, setCopies] = useState<Record<string, DeviceCopy>>({});
  const [reloads, setReloads] = useState(0);
  const reload = useCallback(() => setReloads((count) => count + 1), []);
  const devicesKey = JSON.stringify(devices.map((device) => [device.id, device.kind, device.folder]));
  // What each device's read depends on, as it is now: a read is only used if it still matches,
  // so a read that ends after a newer one, or after the device was edited or removed, is dropped.
  const readKey = (device: Device) => JSON.stringify([device.kind, device.folder, offline]);
  const current = useRef(new Map<string, string>());
  current.current = new Map(devices.map((device) => [device.id, readKey(device)]));
  // The read under way for each device. A folder on a share that does not answer would otherwise
  // start one more read at each refresh while the first ones still wait.
  const pending = useRef(new Map<string, string>());

  useEffect(() => {
    // Not before the archive is loaded: a Hermes scan writes to it.
    if (!archiveReady) return;
    const kept = new Set(devices.map((device) => device.id));
    const keep = <T,>(record: Record<string, T>, keyOf: (key: string) => string | undefined) =>
      Object.fromEntries(Object.entries(record).filter(([key]) => kept.has(keyOf(key) ?? "")));
    // What was read of a removed device goes.
    keepDeviceDays([...kept]);
    setStates((current) => keep(current, deviceOf));
    setIds((current) => keep(current, (key) => key));
    setCopies((current) => keep(current, (key) => key));
    for (const device of devices) {
      const key = readKey(device);
      // The same read already under way gives the answer this one would.
      if (pending.current.get(device.id) === key) continue;
      pending.current.set(device.id, key);
      void readDevice(device, offline).then((read) => {
        if (pending.current.get(device.id) === key) pending.current.delete(device.id);
        if (current.current.get(device.id) !== key) return;
        if (!read.ok) {
          // The figures read last stay on screen, said to be old by the device's notice.
          setStates((current) => {
            const next = { ...current };
            for (const [id, state] of Object.entries(current)) {
              if (deviceOf(id) !== device.id) continue;
              next[id] = { status: "error", message: read.problem, previous: reportOf(state), previousAt: loadedAtOf(state) };
            }
            return next;
          });
          setCopies((current) => ({ ...current, [device.id]: { copiedAt: current[device.id]?.copiedAt ?? null, problem: read.problem } }));
          return;
        }
        if (read.days) setDeviceDays(device.id, read.days);
        if (device.kind === "hermes") {
          const [id] = read.ids;
          const state = read.states[id];
          if (state.status === "ready") cacheReport(id, state.report, state.loadedAt, !offline);
        }
        setStates((current) => {
          const next = Object.fromEntries(Object.entries(current).filter(([id]) => deviceOf(id) !== device.id));
          return { ...next, ...read.states };
        });
        setIds((current) => ({ ...current, [device.id]: read.ids }));
        setCopies((current) => ({ ...current, [device.id]: { copiedAt: read.copiedAt } }));
      });
    }
  }, [archiveReady, devicesKey, offline, tick, reloads]);

  // A Hermes device always has its one source: before its first read, or when that read fails,
  // the report kept in the archive stands for it (see useUsageReports).
  const allIds = useMemo(() => {
    const result: Record<string, string[]> = {};
    for (const device of devices) {
      const found = device.kind === "hermes" ? [deviceSource(device.id)] : ids[device.id];
      if (found) result[device.id] = found;
    }
    return result;
  }, [ids, devicesKey]);
  return { states, ids: allIds, copies, reload };
}
