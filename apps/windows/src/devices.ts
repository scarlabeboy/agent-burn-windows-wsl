import { isDict, validDaily, validReports, type CachedReport, type DailyStore, type ReportStore } from "./archive";
import type { DayStore } from "./dailyArchive";

/**
 * Other devices (Settings › Other devices): a folder where the user puts copies made on another
 * computer, by the means of their choice. `windows`: the archive files of another AI Usage Radar.
 * `hermes`: a copy of the `state.db` of a Hermes server or VM, which the CLI reads.
 */
export const DEVICE_KINDS = ["windows", "hermes"] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];

export interface Device {
  /** Drawn at creation and never changed: renaming or moving a device keeps its history. */
  id: string;
  kind: DeviceKind;
  /** Shown in the side bar. */
  name: string;
  folder: string;
}

export const MAX_DEVICES = 10;
export const MAX_NAME = 30;
const MAX_FOLDER = 500;
const ID_LENGTH = 8;
const ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";
const ID = new RegExp(`^[a-z0-9]{${ID_LENGTH}}$`);
/** A copy older than this is late: the device's figures stop at that date. */
export const STALE_MS = 2 * 24 * 3600_000;

/** A name as shown: trimmed, inner spaces collapsed. */
export const cleanName = (name: string) => name.trim().replace(/\s+/g, " ");
const sameName = (a: string, b: string) => cleanName(a).toLocaleLowerCase() === cleanName(b).toLocaleLowerCase();
/** A folder written any way, to tell whether two entries are the same one. */
const folderKey = (path: string) => path.trim().replace(/[\\/]+$/, "").toLowerCase();

/** The stored devices, checked one by one: a damaged entry, or a repeated id, name or folder, is dropped. */
export function readDevices(stored: unknown): Device[] | undefined {
  if (!Array.isArray(stored)) return undefined;
  const result: Device[] = [];
  for (const entry of stored) {
    if (result.length >= MAX_DEVICES) break;
    if (!isDict(entry)) continue;
    const { id, kind, name, folder } = entry;
    if (typeof id !== "string" || !ID.test(id)) continue;
    if (!(DEVICE_KINDS as readonly unknown[]).includes(kind)) continue;
    if (typeof name !== "string" || typeof folder !== "string") continue;
    const shown = cleanName(name);
    if (shown === "" || shown.length > MAX_NAME || folder.trim() === "" || folder.length > MAX_FOLDER) continue;
    const repeated = result.some(
      (kept) => kept.id === id || sameName(kept.name, shown) || folderKey(kept.folder) === folderKey(folder),
    );
    if (!repeated) result.push({ id, kind: kind as DeviceKind, name: shown, folder });
  }
  return result.length > 0 ? result : undefined;
}

/** The name chosen for this computer, or undefined to keep the default one. */
export function readDeviceName(stored: unknown): string | undefined {
  if (typeof stored !== "string") return undefined;
  const shown = cleanName(stored);
  return shown !== "" && shown.length <= MAX_NAME ? shown : undefined;
}

/**
 * Why `name` cannot name a device, or undefined if it can. Every name in the side bar differs,
 * this computer's included; `exceptId` is the device being renamed.
 */
export function nameProblem(
  name: string,
  devices: Device[],
  thisName: string,
  exceptId?: string,
): "empty" | "long" | "taken" | undefined {
  const shown = cleanName(name);
  if (shown === "") return "empty";
  if (shown.length > MAX_NAME) return "long";
  const others = devices.filter((device) => device.id !== exceptId).map((device) => device.name);
  return [...others, thisName].some((other) => sameName(other, shown)) ? "taken" : undefined;
}

/** Whether `folder` is already the folder of a device other than `exceptId`. */
export const folderTaken = (folder: string, devices: Device[], exceptId?: string) =>
  devices.some((device) => device.id !== exceptId && folderKey(device.folder) === folderKey(folder));

/** A new id, unlike those of `devices`. */
export function newDeviceId(devices: Device[], random: () => number = Math.random): string {
  for (;;) {
    const id = Array.from({ length: ID_LENGTH }, () => ID_CHARS[Math.floor(random() * ID_CHARS.length)]).join("");
    if (ID.test(id) && !devices.some((device) => device.id === id)) return id;
  }
}

/** The sources of another device: `device:<id>` (Hermes), `device:<id>:windows`, `device:<id>:wsl:<name>`. */
export type DeviceSourceId = `device:${string}`;

export const deviceSource = (deviceId: string, own?: string): DeviceSourceId =>
  own ? `device:${deviceId}:${own}` : `device:${deviceId}`;

/** The device a source belongs to, or undefined for a source of this computer. */
export const deviceOf = (sourceId: string): string | undefined =>
  new RegExp(`^device:([a-z0-9]{${ID_LENGTH}})(?::|$)`).exec(sourceId)?.[1];

/**
 * The sources another AI Usage Radar reads on its own computer. Its other devices are left out:
 * two computers that add each other would otherwise count each other's days twice, in a loop.
 */
export const isOwnSource = (key: string) => key === "windows" || /^wsl:./.test(key);

/** What `read_device_files` returns (devices.rs). */
export interface DeviceFiles {
  dailyMetrics: unknown;
  reportCache: unknown;
  /** The date of the latest of the two files, in ms. */
  modifiedAt: number | null;
}

/** The figures of another AI Usage Radar, per source of that device. */
export interface DeviceData {
  /** Its last full scan of each source, when it saved one. */
  reports: Record<DeviceSourceId, CachedReport>;
  /** Every day it kept, per harness. */
  days: Record<DeviceSourceId, DayStore>;
  copiedAt: number | null;
}

/** The files are of a version this app does not know: the other one was updated, or this one. */
export const UNKNOWN_FORMAT = "device-unknown-format";

/** The device's own sources of a store, renamed as sources of this device. */
function ownSources<T>(deviceId: string, sources: Record<string, unknown>): Record<DeviceSourceId, T> {
  const result: Record<DeviceSourceId, T> = {};
  for (const [key, value] of Object.entries(sources)) {
    if (isOwnSource(key)) result[deviceSource(deviceId, key)] = value as T;
  }
  return result;
}

const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value);
/** A day of the calendar written "2026-12-05": the charts compute weeks from it. */
export const isDay = (value: unknown) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
  new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const validDays = (rows: unknown) =>
  Array.isArray(rows) && rows.every((row) => isDict(row) && isDay(row.date) && finite(row.tokens) && finite(row.cost));
const validModels = (rows: unknown) =>
  Array.isArray(rows) &&
  rows.every(
    (row) => isDict(row) && typeof row.model === "string" && finite(row.totalCost) && finite(row.totalTokens),
  );

/**
 * Each row of a report read from another computer, which the app adds up with its own: one
 * damaged row would break every page at each launch. This app's own archive only holds what it
 * wrote, so `validReports` does not go that far.
 */
function validRows({ report }: CachedReport): boolean {
  const breakdown = (agent: CachedReport["report"]["agents"][number]) => [
    agent.tokenBreakdown.input,
    agent.tokenBreakdown.output,
    agent.tokenBreakdown.cacheRead,
    agent.tokenBreakdown.cacheWrite,
  ];
  return (
    finite(report.totals.totalCost) &&
    finite(report.totals.totalTokens) &&
    validDays(report.daily) &&
    validModels(report.models) &&
    report.agents.every(
      (agent) =>
        validDays(agent.daily) && validModels(agent.models) && breakdown(agent).every(finite),
    )
  );
}

/**
 * The figures of another AI Usage Radar from its files, checked as this app checks its own, and
 * each row of its reports too. Throws `UNKNOWN_FORMAT` for a version or a content it cannot read.
 */
export function deviceData(deviceId: string, files: DeviceFiles): DeviceData {
  const daily: unknown = files.dailyMetrics;
  if (!isDict(daily) || daily.version !== 1 || !isDict(daily.sources)) throw new Error(UNKNOWN_FORMAT);
  const days = ownSources<DayStore>(deviceId, daily.sources);
  if (!validDaily({ version: 1, sources: days } as DailyStore)) throw new Error(UNKNOWN_FORMAT);
  const dates = Object.values(days).flatMap((harnesses) => Object.values(harnesses).flatMap(Object.keys));
  if (!dates.every(isDay)) throw new Error(UNKNOWN_FORMAT);

  let reports: Record<DeviceSourceId, CachedReport> = {};
  const cache: unknown = files.reportCache;
  if (cache !== null && cache !== undefined) {
    if (!isDict(cache) || cache.version !== 1 || !isDict(cache.sources)) throw new Error(UNKNOWN_FORMAT);
    reports = ownSources<CachedReport>(deviceId, cache.sources);
    if (!validReports({ version: 1, sources: reports } as ReportStore) || !Object.values(reports).every(validRows))
      throw new Error(UNKNOWN_FORMAT);
  }
  return { reports, days, copiedAt: typeof files.modifiedAt === "number" ? files.modifiedAt : null };
}

/** Whether a copy made at `copiedAt` is late at `now`; an unknown date is not said to be. */
export const isLate = (copiedAt: number | null, now: number) => copiedAt !== null && now - copiedAt > STALE_MS;

/** What is known of the last copy of a device (see useDeviceReports). */
export interface DeviceCopy {
  /** When the copy was made, as far as its files tell (null: unknown). */
  copiedAt: number | null;
  /** Why the last read failed, until one works: an error code (`device-…`) or a message. */
  problem?: string;
}

/** What the page and the side bar flag about a device: its last read failed, or its copy is late. */
export type CopyIssue = { kind: "problem"; problem: string } | { kind: "late"; copiedAt: number };

export function copyIssue(copy: DeviceCopy | undefined, now: number): CopyIssue | undefined {
  if (!copy) return undefined;
  if (copy.problem !== undefined) return { kind: "problem", problem: copy.problem };
  return copy.copiedAt !== null && isLate(copy.copiedAt, now) ? { kind: "late", copiedAt: copy.copiedAt } : undefined;
}
