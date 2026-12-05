import { useMemo, useSyncExternalStore } from "react";
import { getVersion, subscribe, weeklyCycles } from "./archive";
import type { CopyIssue } from "./devices";
import { errorText } from "./errors";
import { locale, t } from "./i18n";
import { LimitUsageChart, ReadingLimitChart } from "./LimitUsageChart";
import { limitDays } from "./limitDays";
import type { LimitUsageDay } from "./limitUsage";
import { isoDate } from "./periods";
import { signInText, type SignInAlert } from "./signIn";
import { Glyph } from "./TitleIcons";
import type { SourceState, TabId } from "./types";
import { useNow } from "./useNow";
import { agentColor, agentLabel } from "./views";

/**
 * The weekly Claude limit per day from the app's own readings, or the reason there is none.
 * Hidden while no weekly Claude quota was ever read (Claude Desktop only, no `claude` sign-in):
 * it would wait for readings that never come, and the quota notice already says why.
 */
export function ReadingLimitSection({ offReason }: { offReason?: string }) {
  const archiveVersion = useSyncExternalStore(subscribe, getVersion);
  const nowMs = useNow(60_000);
  const today = isoDate(new Date(nowMs));
  const cycles = useMemo(() => weeklyCycles("claude"), [archiveVersion]);
  const days = useMemo(() => limitDays(cycles, nowMs), [cycles, today]);
  if (offReason) return <div className="notice">{offReason}</div>;
  if (!cycles.some((cycle) => cycle.samples.length > 0)) return null;
  return <ReadingLimitChart days={days} color={agentColor("claude")} />;
}

/**
 * The weekly Codex limit per day, or the reason there is none to show: the expired sign-in only
 * when every source of the tab was refused for it, the usual words otherwise.
 */
export function LimitUsageSection({
  offReason,
  best,
  attempted,
  signInEnded,
  label,
}: {
  offReason?: string;
  best?: { id: string; days: LimitUsageDay[] };
  attempted: boolean;
  signInEnded: boolean;
  label: (id: string) => string;
}) {
  const text = t().app;
  if (offReason) return <div className="notice">{offReason}</div>;
  if (best) return <LimitUsageChart days={best.days} where={label(best.id)} />;
  if (signInEnded) return <div className="notice">{text.limitUsageSignInEnded}</div>;
  return <div className="notice">{attempted ? text.limitUsageUnread : text.limitUsageLoading}</div>;
}

/**
 * Why a harness page has no quota, in the words of the open tab, like the quota banners: an icon,
 * the verdict in bold, then why, with the CLI's own message on hover when there is one.
 */
export function QuotaMissing({ harness, tab, wslRunning, cause }: {
  harness: string;
  tab: TabId;
  wslRunning: boolean;
  cause?: string;
}) {
  const name = agentLabel(harness);
  const text = t().app;
  // WSL stopped is a state the user chose, not a failure.
  const wslOff = tab === "wsl" && !wslRunning;
  const why = wslOff ? text.quotaWslOff : cause ? sentence(errorText(cause)) : text.quotaSignIn(harness);
  return (
    <div className="notice notice-flag" title={cause}>
      <Glyph kind={wslOff ? "about" : "alert"} size={16} />
      <span>
        <strong>{text.quotaUnread(name, wslOff ? undefined : text.quotaWhere[tab])}</strong> {why}
      </span>
    </div>
  );
}

/**
 * The sign-ins to renew, at the top of their harness page, whatever the tab: in red once the quota
 * is lost, in yellow before (three days for Claude Code, two for Codex). Each says what to run
 * where.
 */
export function SignInNotices({ alerts, nowMs }: { alerts: SignInAlert[]; nowMs: number }) {
  return (
    <>
      {alerts.map((alert) => {
        const { title, body } = signInText(alert, nowMs);
        const ended = alert.state === "ended";
        return (
          <div key={alert.sourceId} className={`notice notice-flag ${ended ? "error" : "warn"}`}>
            <Glyph kind={ended ? "alert" : "clock"} size={16} />
            <span>
              <strong>{title}</strong> {body}
            </span>
          </div>
        );
      })}
    </>
  );
}

/** When a device's copy was made, to the minute. */
export const formatCopiedAt = (ms: number) =>
  new Intl.DateTimeFormat(locale(), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(ms);

/** What is wrong with a device's copy, with what to do. */
export const copyIssueText = (name: string, issue: CopyIssue) =>
  issue.kind === "late"
    ? t().app.deviceLate(name, formatCopiedAt(issue.copiedAt))
    : t().app.deviceProblem(name, issue.problem, errorText(issue.problem));

/** The other devices shown whose copy is late or could not be read, each named. */
export function DeviceNotices({ issues }: { issues: { name: string; issue: CopyIssue }[] }) {
  return (
    <>
      {issues.map(({ name, issue }) => (
        <div key={name} className="notice notice-flag warn">
          <Glyph kind={issue.kind === "late" ? "clock" : "alert"} size={16} />
          <span>{copyIssueText(name, issue)}</span>
        </div>
      ))}
    </>
  );
}

/** An error fragment ("WSL ne répond pas") as a sentence of its own, after the bold verdict. */
const sentence = (fragment: string) =>
  fragment.charAt(0).toUpperCase() + fragment.slice(1) + (/[.!?…]$/.test(fragment) ? "" : ".");

export const noUsage = (tokens: number, cost: number) => tokens === 0 && cost === 0;

/** A chosen period without any usage, instead of a page of zeros. */
export function EmptyPeriod({ period, harness }: { period: string; harness?: string }) {
  return <div className="notice">{t().app.emptyPeriod(period, harness)}</div>;
}

/** A source still being read, or its read error with the app's own errors in the interface language. */
export function Pending({ state, label }: { state: SourceState | undefined; label: string }) {
  if (state?.status === "error") {
    return (
      <div className="notice error" title={state.message}>
        <strong>{t().app.readFailed(label.charAt(0).toUpperCase() + label.slice(1))}</strong>{" "}
        {errorText(state.message)}
      </div>
    );
  }
  return <div className="notice">{t().app.reading(label)}</div>;
}
