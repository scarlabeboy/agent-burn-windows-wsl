import { invoke } from "@tauri-apps/api/core";
import { readDataFolders, type DataFolders } from "./dataFolders";
import { readDeviceName, readDevices, type DeviceFiles, type DeviceKind } from "./devices";
import { isLang } from "./i18n";
import type { LimitUsageDay } from "./limitUsage";
import { readMultiAccount } from "./multiAccount";
import { PERIODS, type Period } from "./periods";
import { readSelection, type Selection } from "./selection";
import { wslSettings } from "./settingsHints";
import { PALETTES, QUOTA_HARNESSES, type Detected, type Palette, type QuotaReading, type Settings, type UsageReport } from "./types";

/** Starts the error of a read when ai-usage-radar-cli.exe is missing; the page words it in its language. */
export const CLI_MISSING = "cli-missing";

/**
 * Starts the error of a CLI run that ended in failure (`run_to_file` in cli.rs). For a quota it
 * only means the quota was unavailable: no sign-in, or no answer from the service.
 */
export const CLI_FAILED = "ai-usage-radar-cli exited with";
/** A quota read refused because the sign-in ended: the harness, this, then its date in ms (cli.rs). */
export const SIGN_IN_ENDED = /^(claude|codex)-sign-in-ended:/;

export const detectSources =() => invoke<Detected>("detect_sources");

/** Keeps every WSL distribution awake while on; call again to renew, with false to stop. */
export const setWslKeepalive = (enabled: boolean) => invoke<void>("set_wsl_keepalive", { enabled });

export interface UsageScope {
  /** Compact dates, `YYYYMMDD`. */
  since?: string;
  until?: string;
}

/**
 * `quotas`: a full scan also reads the subscription block online (`--value`). `folders`: extra data
 * folders, read on Windows only (a WSL source reads its own).
 */
export const loadUsage = (
  distro: string | null,
  offline: boolean,
  quotas: boolean,
  scope: UsageScope = {},
  agents?: string[],
  folders?: DataFolders,
) =>
  invoke<UsageReport>("load_usage", {
    distro,
    offline,
    quotas,
    since: scope.since ?? null,
    until: scope.until ?? null,
    agents: agents ?? null,
    folders: distro === null && folders ? { claude: folders.claude ?? [], codex: folders.codex ?? [] } : null,
  });

/** Whether `path` holds data of `harness` (an extra folder chosen in the settings). */
export const checkDataFolder = (harness: string, path: string) => invoke<boolean>("check_data_folder", { harness, path });

/** Rejects with a code (`device-…`, devices.rs) when `path` cannot be added as a device of `kind`. */
export const checkDeviceFolder = (kind: DeviceKind, path: string) => invoke<void>("check_device_folder", { kind, path });

/** The archive files another AI Usage Radar left in `folder` (see `deviceData`). */
export const loadDeviceFiles = (folder: string) => invoke<DeviceFiles>("read_device_files", { folder });

/** A scan of the Hermes copy in `folder`, with the date of that copy in ms. */
export const loadDeviceUsage = (folder: string, offline: boolean, scope: UsageScope = {}) =>
  invoke<{ report: UsageReport; copiedAt: number | null }>("load_device_usage", {
    folder,
    offline,
    since: scope.since ?? null,
    until: scope.until ?? null,
  });

/** Weekly Codex limit used per day by surface and model (empty when it cannot be read). */
export const loadLimitUsage = (distro: string | null) =>
  invoke<LimitUsageDay[]>("load_limit_usage", { distro });

export const loadQuota = (harness: string, distro: string | null, force: boolean) =>
  invoke<QuotaReading>("load_quota", { harness, distro, force });

export interface BackfillSeries {
  windowMinutes: number;
  endMinute: number;
  /** `[timestamp ms, used percent]`, oldest first. */
  samples: [number, number][];
}

type ArchiveName = "quota-history" | "report-cache" | "daily-metrics";

export const archiveRead = <T>(name: ArchiveName) => invoke<T | null>("archive_read", { name });

export const archiveWrite = (name: ArchiveName, value: unknown) =>
  invoke<void>("archive_write", { name, value });

export const backfillCodex = (distro: string | null, sinceMs: number) =>
  invoke<BackfillSeries[]>("backfill_codex", { distro, sinceMs });

const SETTINGS_KEY = "abf.settings";
const defaults: Settings = {
  wslRead: true,
  wslMode: "auto",
  offline: false,
  quotas: true,
  refreshMinutes: 10,
  closeToTray: false,
  claudeRenew: false,
  restartOnCrash: true,
  autoUpdate: true,
  harnessStates: {},
  theme: "system",
  palette: "aquamarine",
  trayIcon: "logo",
  trayWindow: "tightest",
};

/** The on/off settings, checked one by one (`wslRead` has its own migration). */
const SWITCHES = ["offline", "quotas", "closeToTray", "claudeRenew", "restartOnCrash", "autoUpdate"] as const;

const SEEN_KEY = "abf.seen-harnesses";

/** Harnesses that have shown usage data at least once, so a disabled one stays listed. */
export function readSeen(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function writeSeen(seen: string[]) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
  } catch {
    // Without storage, harnesses are simply detected again at the next scan.
  }
}

/** The intervals offered, in minutes (0, never, comes apart). */
export const REFRESH_CHOICES = [5, 10, 30];

export function readSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaults;
    const stored = JSON.parse(raw);
    if (typeof stored !== "object" || stored === null || Array.isArray(stored)) return defaults;
    const { wslEnabled: _old, ...rest } = stored;
    // "Every minute" is no longer offered: a scan can take half a minute. Any other value (a
    // damaged file) would scan nonstop or never, so only the offered ones are kept.
    const refreshMinutes =
      stored.refreshMinutes === 1
        ? 5
        : stored.refreshMinutes === 0 || REFRESH_CHOICES.includes(stored.refreshMinutes)
          ? stored.refreshMinutes
          : defaults.refreshMinutes;
    // A damaged value here would break the first render (`Object.keys(null)`).
    const harnessStates =
      typeof stored.harnessStates === "object" && stored.harnessStates !== null && !Array.isArray(stored.harnessStates)
        ? stored.harnessStates
        : defaults.harnessStates;
    // An unknown language is dropped, so Windows' own language decides again.
    const language = isLang(stored.language) ? stored.language : undefined;
    const theme = stored.theme === "dark" || stored.theme === "light" ? stored.theme : "system";
    // Aquamarine for everyone until another theme is chosen, the users of the orange versions included.
    const palette: Palette = (PALETTES as readonly string[]).includes(stored.palette) ? stored.palette : "aquamarine";
    const trayIcon =
      stored.trayIcon === "all" || (QUOTA_HARNESSES as string[]).includes(stored.trayIcon) ? stored.trayIcon : "logo";
    const trayWindow = ["session", "weekly"].includes(stored.trayWindow) ? stored.trayWindow : "tightest";
    // Checked line by line: a damaged value would break the settings page or the plan total.
    const multiAccount = readMultiAccount(stored.multiAccount);
    const dataFolders = readDataFolders(stored.dataFolders);
    const devices = readDevices(stored.devices);
    const thisDeviceName = readDeviceName(stored.thisDeviceName);
    // A switch saved as anything but true or false (a damaged file) takes its default: a text
    // "offline" would otherwise reach the CLI and fail every scan.
    const switches = Object.fromEntries(
      SWITCHES.map((key) => [key, typeof stored[key] === "boolean" ? stored[key] : defaults[key]]),
    );
    return {
      ...defaults,
      ...rest,
      ...switches,
      ...wslSettings(stored),
      refreshMinutes,
      harnessStates,
      language,
      theme,
      palette,
      trayIcon,
      trayWindow,
      multiAccount,
      dataFolders,
      devices,
      thisDeviceName,
    };
  } catch {
    return defaults;
  }
}

export function writeSettings(settings: Settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Settings simply do not persist when storage is unavailable.
  }
}

const FOLDED_KEY = "abf.foldedSettings";

/** The settings sections the user folded; all of them are open until folded. */
export function readFolded(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** Folds or opens one section, kept for the next launch. */
export function writeFolded(id: string, folded: boolean) {
  try {
    const others = readFolded().filter((entry) => entry !== id);
    localStorage.setItem(FOLDED_KEY, JSON.stringify(folded ? [...others, id] : others));
  } catch {
    // The section simply opens again at the next launch.
  }
}

// Named after the environment tab it held before other devices: that choice stays valid.
const TAB_KEY = "abf.tab";

export function readStoredSelection(): Selection | null {
  try {
    return readSelection(localStorage.getItem(TAB_KEY));
  } catch {
    return null;
  }
}

export function writeSelection(selection: Selection) {
  try {
    localStorage.setItem(TAB_KEY, selection);
  } catch {
    // The start selection simply is not remembered.
  }
}

const PERIOD_KEY = "abf.period";

export function readPeriod(): Period {
  try {
    const raw = localStorage.getItem(PERIOD_KEY) as Period | null;
    return raw && PERIODS.includes(raw) ? raw : "all";
  } catch {
    return "all";
  }
}

export function writePeriod(period: Period) {
  try {
    localStorage.setItem(PERIOD_KEY, period);
  } catch {
    // The period simply is not remembered.
  }
}

export const setCloseToTray = (enabled: boolean) => invoke<void>("set_close_to_tray", { enabled });
export const setClaudeRenew = (enabled: boolean) => invoke<void>("set_claude_renew", { enabled });
export const setRestartOnCrash = (enabled: boolean) => invoke<void>("set_restart_on_crash", { enabled });
export const getAutostart = () => invoke<boolean>("get_autostart");
export const setAutostart = (enabled: boolean) => invoke<void>("set_autostart", { enabled });
export const setTrayTooltip = (text: string) => invoke<void>("set_tray_tooltip", { text });
/** A square RGBA picture for the notification-area icon; null puts the logo back. */
export const setTrayIcon = (rgba: number[] | null, size: number) =>
  invoke<void>("set_tray_icon", { rgba, size });
/** Agent Burn Windows, this app's earlier name: still installed, and whether its data was copied here. */
export type OldApp = { installed: boolean; dataCopied: boolean; chosenFolder: boolean };
export const oldApp = () => invoke<OldApp>("old_app");
/** Opens its own uninstaller, where the user confirms. */
export const uninstallOldApp = () => invoke<void>("uninstall_old_app");
/** The title bar and tray logo follow the colour theme. */
export const setAppLogo = (palette: Palette) => invoke<void>("set_app_logo", { palette });
export const setTrayLabels = (labels: { open: string; refresh: string; quit: string }) =>
  invoke<void>("set_tray_labels", labels);
/** Ends the process, once the archive is saved after `quit-requested`. */
export const quitApp = () => invoke<void>("quit_app");
export const markUpdate = (on: boolean) => invoke<void>("mark_update", { on });
/** The installer of an update goes to a fixed folder an antivirus can exclude (see updates.rs). */
export const setUpdateFolder = (on: boolean) => invoke<void>("set_update_folder", { on });
