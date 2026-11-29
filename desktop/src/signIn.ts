import { SIGN_IN_ENDED } from "./api";
import { locale, t } from "./i18n";
import { formatDuration } from "./quota";
import type { QuotaReading, SourceId } from "./types";

/** How long before a Claude Code sign-in stops being renewable the app warns about it. */
export const SIGN_IN_WARN_MS = 3 * 86_400_000;

/**
 * `ended`: no longer renewable and the quota is lost. `over`: no longer renewable, the last
 * access still reads the quota for a few hours. `soon`: renewable for less than three days.
 */
export type SignInState = "ended" | "over" | "soon";

export interface SignInAlert {
  sourceId: SourceId;
  /** When the sign-in stops (or stopped) being renewable, in ms. */
  endsAt: number;
  state: SignInState;
}

/** The end date carried by a quota read refused for an ended sign-in (see `SIGN_IN_ENDED`). */
export function signInEndedAt(error: string | undefined): number | undefined {
  if (!error?.startsWith(SIGN_IN_ENDED)) return undefined;
  const ms = Number(error.slice(SIGN_IN_ENDED.length));
  return isDate(ms) ? ms : undefined;
}

/** A date that can be shown: a later one would stop the page from rendering. */
const isDate = (ms: number) => Number.isFinite(ms) && ms > 0 && ms <= 8.64e15;

/**
 * The Claude Code sign-ins to renew, in every source read: one whose quota read was refused for
 * an ended sign-in, or one whose last reading dates its end within three days. Only `/login`
 * moves that date: a renewal by the app or by Claude Code leaves it.
 */
export function signInAlerts(
  ids: SourceId[],
  quotas: Record<string, Record<string, QuotaReading>>,
  errors: Record<string, string>,
  nowMs: number,
): SignInAlert[] {
  const alerts: SignInAlert[] = [];
  for (const sourceId of ids) {
    const endedAt = signInEndedAt(errors[`${sourceId}|claude`]);
    if (endedAt !== undefined) {
      alerts.push({ sourceId, endsAt: endedAt, state: "ended" });
      continue;
    }
    const endsAt = quotas[sourceId]?.claude?.signInEndsAt;
    if (endsAt === undefined || !isDate(endsAt) || endsAt - nowMs > SIGN_IN_WARN_MS) continue;
    alerts.push({ sourceId, endsAt, state: endsAt <= nowMs ? "over" : "soon" });
  }
  return alerts;
}

/** The alert to flag in the side bar: an ended sign-in first. */
export const worstSignIn = (alerts: SignInAlert[]): SignInAlert | undefined =>
  alerts.find((alert) => alert.state === "ended") ?? alerts[0];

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
  if (alert.state === "ended") return { title: text.signInEndedTitle(where), body: text.signInEnded(date, terminal) };
  if (alert.state === "over") return { title: text.signInSoonTitle(where), body: text.signInOver(date, terminal) };
  const left = formatDuration((alert.endsAt - nowMs) / 60_000);
  return { title: text.signInSoonTitle(where), body: text.signInSoon(left, date, terminal) };
}
