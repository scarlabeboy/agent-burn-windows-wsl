import { SIGN_IN_ENDED } from "./api";
import { locale, t } from "./i18n";
import { formatDuration } from "./quota";
import type { QuotaReading, SourceId } from "./types";

/** The harnesses whose sign-in end the CLI dates. */
export const SIGN_IN_HARNESSES = ["claude", "codex"] as const;
export type SignInHarness = (typeof SIGN_IN_HARNESSES)[number];

/** How long before a Claude Code sign-in stops being renewable the app warns about it. */
export const SIGN_IN_WARN_MS = 3 * 86_400_000;
/**
 * How long before a Codex access token expires the app warns about it: Codex renews the token
 * when it starts, but only once its last renewal is eight days old (the token lasts ten). Earlier,
 * starting Codex would not clear the warning.
 */
export const CODEX_WARN_MS = 2 * 86_400_000;

const WARN_MS: Record<SignInHarness, number> = { claude: SIGN_IN_WARN_MS, codex: CODEX_WARN_MS };

/**
 * `ended`: the quota is lost. `over` (Claude Code only): no longer renewable, the last access
 * still reads the quota for a few hours. `soon`: ends within the warning time.
 */
export type SignInState = "ended" | "over" | "soon";

export interface SignInAlert {
  sourceId: SourceId;
  harness: SignInHarness;
  /** When the sign-in stops (or stopped) being renewable, or the Codex token expires, in ms. */
  endsAt: number;
  state: SignInState;
}

/** The end date carried by a quota read refused for an ended sign-in (see `SIGN_IN_ENDED`). */
export function signInEndedAt(error: string | undefined): number | undefined {
  const start = error === undefined ? null : SIGN_IN_ENDED.exec(error);
  if (!start || error === undefined) return undefined;
  const ms = Number(error.slice(start[0].length));
  return isDate(ms) ? ms : undefined;
}

/**
 * Every source read for a harness was refused for an ended sign-in: the cause is certain. Any
 * other failure, or a source not answered yet, leaves it unknown.
 */
export const allSignInEnded = (errors: (string | undefined)[]): boolean =>
  errors.length > 0 && errors.every((error) => signInEndedAt(error) !== undefined);

/** A date that can be shown: a later one would stop the page from rendering. */
const isDate = (ms: number) => Number.isFinite(ms) && ms > 0 && ms <= 8.64e15;

/**
 * The sign-ins to renew, in every source read: one whose quota read was refused for an ended
 * sign-in, or one whose last reading dates its end within the warning time. For Claude Code only
 * `/login` moves that date; for Codex, starting Codex near the end does.
 */
export function signInAlerts(
  ids: SourceId[],
  quotas: Record<string, Record<string, QuotaReading>>,
  errors: Record<string, string>,
  nowMs: number,
): SignInAlert[] {
  const alerts: SignInAlert[] = [];
  for (const harness of SIGN_IN_HARNESSES) {
    for (const sourceId of ids) {
      const endedAt = signInEndedAt(errors[`${sourceId}|${harness}`]);
      if (endedAt !== undefined) {
        alerts.push({ sourceId, harness, endsAt: endedAt, state: "ended" });
        continue;
      }
      const endsAt = quotas[sourceId]?.[harness]?.signInEndsAt;
      if (endsAt === undefined || !isDate(endsAt) || endsAt - nowMs > WARN_MS[harness]) continue;
      if (endsAt > nowMs) alerts.push({ sourceId, harness, endsAt, state: "soon" });
      // A Codex token past its end no longer reads the quota: the next read says so.
      else if (harness === "claude") alerts.push({ sourceId, harness, endsAt, state: "over" });
    }
  }
  return alerts;
}

/** The alert to flag in the side bar for a harness: an ended sign-in first. */
export const worstSignIn = (alerts: SignInAlert[], harness?: SignInHarness): SignInAlert | undefined => {
  const own = harness === undefined ? alerts : alerts.filter((alert) => alert.harness === harness);
  return own.find((alert) => alert.state === "ended") ?? own[0];
};

/** Always with the date: the end can fall on any day of the week to come. */
const formatEnd = (ms: number) =>
  new Intl.DateTimeFormat(locale(), {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(ms);

/** The verdict and what to do, in the words of the source concerned. */
export function signInText(alert: SignInAlert, nowMs: number): { title: string; body: string } {
  const text = t().app;
  const distro = alert.sourceId === "windows" ? undefined : alert.sourceId.slice(4);
  const where = distro === undefined ? text.signInWindows : text.signInWsl(distro);
  const terminal = distro === undefined ? text.signInTerminalWindows : text.signInTerminalWsl(distro);
  const date = formatEnd(alert.endsAt);
  const left = formatDuration(Math.max(0, alert.endsAt - nowMs) / 60_000);
  if (alert.harness === "codex") {
    if (alert.state === "ended") {
      return { title: text.codexSignInEndedTitle(where), body: text.codexSignInEnded(date, terminal) };
    }
    return { title: text.codexSignInSoonTitle(where), body: text.codexSignInSoon(left, date, terminal) };
  }
  if (alert.state === "ended") return { title: text.signInEndedTitle(where), body: text.signInEnded(date, terminal) };
  if (alert.state === "over") return { title: text.signInSoonTitle(where), body: text.signInOver(date, terminal) };
  return { title: text.signInSoonTitle(where), body: text.signInSoon(left, date, terminal) };
}
