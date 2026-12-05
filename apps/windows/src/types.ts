import type { Device } from "./devices";
import type { HarnessStates } from "./harnesses";
import type { Lang } from "./i18n";

export interface DailyPoint {
  date: string;
  tokens: number;
  cost: number;
}

export interface ModelRow {
  model: string;
  percentage: number;
  totalCost: number;
  totalTokens: number;
}

export interface ModelPricing {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
  inputAbove200k?: number;
  outputAbove200k?: number;
  cacheWriteAbove200k?: number;
  cacheReadAbove200k?: number;
  fastMultiplier?: number;
}

export interface TokenBreakdown {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface AgentReport {
  agent: string;
  daily: DailyPoint[];
  models: ModelRow[];
  tokenBreakdown: TokenBreakdown;
  totalCost: number;
  totalTokens: number;
  /** Frontend-only: days added from the daily archive, without per-model detail. */
  archivedDays?: number;
}

export interface SubscriptionEstimate {
  fullQuotaValue: number;
  monthlyValue: number;
  projectedUsePercent: number;
  valueMultiple: number | null;
}

/** One subscription from `summary --value`. Plan and price are null when unknown. */
export interface SubscriptionAgent {
  agent: string;
  plan: string | null;
  pricePerMonth: number | null;
  liveLimits: boolean;
  periodUsage: number;
  /** The quota window the estimate is built on, with this source's own spend in it. */
  window?: { label: string; usedPercent: number; elapsedMinutes: number; apiEquivalentSpent: number } | null;
  resetCreditsAvailable: number | null;
  estimate: SubscriptionEstimate | null;
}

export interface ScopedWindow {
  name: string;
  usedPercent: number;
  resetsAtMs: number | null;
}

/** Claude account meters, reported only when Anthropic returns them. */
export interface ClaudeAccount {
  observedAtMs?: number;
  scoped: ScopedWindow[];
  extraEnabled: boolean | null;
  extraUsedUSD: number | null;
  extraLimitUSD: number | null;
  extraUsedPercent: number | null;
}

/** Shape of `ai-usage-radar-cli summary --value --json`. */
export interface UsageReport {
  agents: AgentReport[];
  daily: DailyPoint[];
  models: ModelRow[];
  totals: { totalCost: number; totalTokens: number };
  pricing?: Record<string, ModelPricing>;
  /** The current prices could not be downloaded: costs use the ones built into the CLI. */
  pricingFallback?: boolean;
  subscription?: { agents: SubscriptionAgent[] };
  claudeAccount?: ClaudeAccount;
  /** Frontend-only: totals are exact but per-model and token-type detail is not yet known. */
  approxDetail?: boolean;
  /** Frontend-only: days added from the daily archive, without per-model detail. */
  archivedDays?: number;
}

export interface Distro {
  name: string;
  user: string | null;
  /** Only running distributions are read: reading a stopped one would start it. */
  running: boolean;
}

export interface Detected {
  distros: Distro[];
}

export interface QuotaWindow {
  windowMinutes: number;
  usedPercent: number;
  elapsedPercent: number;
}

/** Private quota protocol of `ai-usage-radar-cli harness <agent>` with AI_USAGE_RADAR_QUOTA_ONLY. */
export interface QuotaReading {
  agent: string;
  observedAt: number;
  window: QuotaWindow;
  sessionWindow?: QuotaWindow;
  /**
   * Claude Code: when its sign-in stops being renewable, when the sign-in file says so. Codex: when
   * its access token expires, unless Codex is started before and renews it.
   */
  signInEndsAt?: number;
}

export type SourceId = "windows" | `wsl:${string}`;

export type SourceState =
  | { status: "idle" }
  | { status: "loading"; previous?: UsageReport; previousAt?: number }
  | { status: "ready"; report: UsageReport; loadedAt: number }
  | { status: "error"; message: string; previous?: UsageReport; previousAt?: number };

export type TabId = "windows" | "wsl" | "computer";

export type WslMode = "auto" | "keep";

/** The colour themes, named after gems; each has a light and a dark version. */
export const PALETTES = ["aquamarine", "amber", "emerald", "amethyst", "ruby", "graphite"] as const;
export type Palette = (typeof PALETTES)[number];

/** Saves new settings, or a change applied to the settings of the moment. */
export type UpdateSettings = (change: Settings | ((current: Settings) => Settings)) => void;

export interface Settings {
  /** Off: Windows only, WSL is never queried and the side bar has no environment choice. */
  wslRead: boolean;
  /** How WSL is read while on: auto, read when it runs and never woken; keep, kept awake. Kept while off. */
  wslMode: WslMode;
  /** No network call at all: quotas and updates are off, usage is priced offline. */
  offline: boolean;
  /** Quotas read every minute (never in offline mode, whatever this says). */
  quotas: boolean;
  /** Minutes between automatic usage scans; 0 disables them. */
  refreshMinutes: number;
  /** Closing the window keeps the app running in the notification area. */
  closeToTray: boolean;
  /** The CLI may renew the Claude Code sign-in, which can sign out a `claude` command. */
  claudeRenew: boolean;
  /** Windows starts the app again after a crash, or when an installer or Windows Update closed it. */
  restartOnCrash: boolean;
  /** Look for a new release at startup and every few hours (never in offline mode, whatever this says). */
  autoUpdate: boolean;
  /** Harnesses turned off: not scanned and removed from the data. */
  harnessStates: HarnessStates;
  /** Interface language once chosen; until then Windows' own language decides. */
  language?: Lang;
  /** Follow Windows unless a light or dark appearance is explicitly chosen. */
  theme: "system" | "dark" | "light";
  /** Colour theme: Aquamarine (blue and teal, the default), Amber (the original orange) and others. */
  palette: Palette;
  /** The notification-area icon: the logo, the remaining quota of this harness, or the lowest of all. */
  trayIcon: "logo" | "all" | QuotaHarness;
  /** Which quota of that harness (or of each, for "all") the icon shows. */
  trayWindow: TrayWindow;
  /** Accounts declared by hand per harness, for people who use more than one. Kept while off. */
  multiAccount?: Partial<Record<QuotaHarness, MultiAccountConfig>>;
  /** Extra folders read on Windows besides the usual one, per harness (usage only, never quotas). */
  dataFolders?: Partial<Record<"claude" | "codex", string[]>>;
  /** Other computers whose usage the user copies into a folder (Settings › Other devices). */
  devices?: Device[];
  /** This computer's name in the side bar, once chosen; until then the default one. */
  thisDeviceName?: string;
}

/** One account declared by hand: an optional name and a plan of `PLAN_CATALOG`, or none chosen yet. */
export interface MultiAccountEntry {
  name: string;
  plan: string | null;
}

export interface MultiAccountConfig {
  on: boolean;
  accounts: MultiAccountEntry[];
}

export type QuotaHarness = "claude" | "codex";

/** The harnesses whose subscription quota the app reads. */
export const QUOTA_HARNESSES: QuotaHarness[] = ["claude", "codex"];

/** The 5-hour session, the weekly quota, or whichever of the two has less left. */
export type TrayWindow = "session" | "weekly" | "tightest";

