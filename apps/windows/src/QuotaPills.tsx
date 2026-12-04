import { percent, t } from "./i18n";
import { freshness, isMonthly, type QuotaCard } from "./quota";

function pillClass(remaining: number): string {
  if (remaining < 20) return "pill bad";
  if (remaining < 50) return "pill mid";
  return "pill ok";
}

/**
 * A harness's quota left as pills: the session on the left when there is one, the long window on
 * the right, the label between. Grey when the reading is not live. Shared by the side bar and the
 * overview, so both say the same thing.
 */
export function QuotaPills({ quota, nowMs, className = "" }: { quota: QuotaCard; nowMs: number; className?: string }) {
  const text = t().app;
  const isStale = !freshness(quota.observedAt, nowMs).fresh;
  const stale = isStale ? " stale" : "";
  // Grey alone says nothing to a screen reader or on a quick look: the tooltip and a hidden word
  // say the figures are the last reading. The word sits inside the label so the pills stay the
  // first and last children (the side bar places them by position).
  return (
    <span
      className={`quota-pills${quota.session ? " both" : ""}${className ? ` ${className}` : ""}`}
      title={isStale ? t().chart.lastReading : undefined}
    >
      {quota.session && (
        <span className={`${pillClass(quota.session.remaining)}${stale}`}>{percent(quota.session.remaining.toFixed(0))}</span>
      )}
      <span className="nav-label">
        {quota.session
          ? text.bothQuotas
          : isMonthly(quota.weekly.window.windowMinutes)
            ? text.monthlyQuota
            : text.weeklyQuota}
        {isStale && <span className="sr-only">, {t().chart.lastReading}</span>}
      </span>
      <span className={`${pillClass(quota.weekly.remaining)}${stale}`}>{percent(quota.weekly.remaining.toFixed(0))}</span>
    </span>
  );
}
