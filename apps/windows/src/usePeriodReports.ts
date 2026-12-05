import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { DataFolders } from "./dataFolders";
import { mergeReports, withoutHarnesses } from "./aggregate";
import { loadDeviceUsage, loadUsage } from "./api";
import { archivedDays } from "./archive";
import { withArchive, type DayStore } from "./dailyArchive";
import { SUBSCRIPTIONS } from "./harnesses";
import { compactDate, filterReport, isoDate, rangeFor, type DateRange, type Period } from "./periods";
import type { QuotaCard } from "./quota";
import { OVERVIEW } from "./Sidebar";
import { loadedAtOf, reportOf } from "./sourceState";
import type { Detected, ModelPricing, SourceState, UsageReport } from "./types";

/**
 * One source's report over a range (null: all time), as every total of the app counts it: its
 * last report filtered locally, without the harnesses turned off, plus the days only the daily
 * archive still has.
 */
export function sourceReport(base: UsageReport, days: DayStore, disabled: string[], range: DateRange | null): UsageReport {
  // A harness turned off since this report was read (a stopped WSL keeps it) stays out.
  const current = withoutHarnesses(base, disabled);
  return withArchive(range ? filterReport(current, range) : current, days, disabled, range ?? undefined);
}

/**
 * The reports of the chosen period for the open tab and page. Totals and daily series are
 * filtered locally and are exact; per-model detail comes from a period scan of the CLI, loaded
 * on demand and asked again after each scan of its source.
 */
export function usePeriodReports({
  period,
  page,
  pageCards,
  cards,
  activeIds,
  activeKey,
  readableKey,
  states,
  disabled,
  disabledKey,
  label,
  archiveReady,
  detected,
  lastScan,
  offline,
  agentsToScan,
  folders,
  hermesFolders,
  noDetailText,
  labelsKey,
  setPricing,
}: {
  period: Period;
  page: string;
  pageCards: QuotaCard[];
  cards: QuotaCard[];
  activeIds: string[];
  activeKey: string;
  readableKey: string;
  states: Record<string, SourceState>;
  disabled: string[];
  disabledKey: string;
  label: (id: string) => string;
  archiveReady: boolean;
  detected: Detected | null;
  lastScan: number;
  offline: boolean;
  agentsToScan: string[] | undefined;
  /** Extra data folders read on Windows (Settings › Data folders). */
  folders: DataFolders | undefined;
  /** The folder of each Hermes device, by its source: its period detail is a scan of its copy. */
  hermesFolders: Record<string, string>;
  /** Why another computer's sources have no period detail: its files only hold its last report. */
  noDetailText: string;
  /** Changes when a source is renamed. */
  labelsKey: string;
  setPricing: Dispatch<SetStateAction<Record<string, ModelPricing>>>;
}) {
  // Per-model detail of a period, with when it was asked for: it is only used while no scan of
  // its source finished after that, or its figures would trail the totals beside them.
  const [details, setDetails] = useState<Record<string, { report: UsageReport; requestedAt: number }>>({});
  const [detailErrors, setDetailErrors] = useState<Record<string, string>>({});
  const detailsRef = useRef(details);
  detailsRef.current = details;
  const statesRef = useRef(states);
  statesRef.current = states;

  // "Since the reset day" needs a weekly quota cycle, so it only applies on Claude and Codex pages.
  const effectivePeriod: Period =
    period === "rtd" && (page === OVERVIEW || pageCards.length === 0) ? "all" : period;
  const resetStartMs = pageCards[0]?.weekly.startMs;
  const today = isoDate(new Date());
  const range = useMemo(
    () => rangeFor(effectivePeriod, new Date(), resetStartMs),
    [effectivePeriod, resetStartMs !== undefined ? isoDate(new Date(resetStartMs)) : undefined, today],
  );
  const rangeSince = range?.since;
  const rangeUntil = range?.until;
  const detailScope = page === OVERVIEW ? "*" : page;
  const detailKey = (id: string) => `${id}|${rangeSince}|${rangeUntil ?? ""}|${detailScope}`;
  const currentDetail = (id: string, key: string) => {
    const detail = detailsRef.current[key];
    return detail && detail.requestedAt >= loadedAtOf(statesRef.current[id]) ? detail.report : undefined;
  };

  const localPartsFor = (range: DateRange | null) =>
    activeKey
      .split(",")
      .filter(Boolean)
      .flatMap((id) => {
        const base = reportOf(states[id]);
        if (!base) return [];
        // Days a harness no longer reports (old logs purged) come back from the daily archive.
        return [{ id, label: label(id), report: sourceReport(base, archivedDays(id), disabled, range) }];
      });
  const localReportFor = (range: DateRange | null) => {
    const parts = localPartsFor(range);
    return parts.length ? mergeReports(parts.map((part) => part.report)) : undefined;
  };
  const localParts = useMemo(
    () => localPartsFor(range),
    [activeKey, states, rangeSince, rangeUntil, disabledKey, labelsKey],
  );
  const localReport = useMemo(
    () => (localParts.length ? mergeReports(localParts.map((part) => part.report)) : undefined),
    [localParts],
  );

  // Under "Since the reset day" the side bar does not follow the open page: each subscription
  // counts from its own reset day, everything else over the whole period, as on their own pages.
  const resetRtd = period === "rtd";
  const resetStarts = resetRtd
    ? SUBSCRIPTIONS.map((id) => {
        const start = cards.find((card) => card.harness === id)?.weekly.startMs;
        return [id, start] as const;
      })
    : [];
  const resetStartsKey = resetStarts
    .map(([id, start]) => `${id}:${start === undefined ? "" : isoDate(new Date(start))}`)
    .join(",");
  const navReport = useMemo(
    () => (resetRtd ? localReportFor(null) : localReport),
    [resetRtd, localReport, activeKey, states, disabledKey],
  );
  const resetSpend = useMemo(
    () =>
      new Map(
        resetStarts.map(([id, start]) => {
          const since = start === undefined ? navReport : localReportFor(rangeFor("rtd", new Date(), start));
          return [id, since?.agents.find((agent) => agent.agent === id)?.totalCost] as const;
        }),
      ),
    [resetStartsKey, navReport],
  );
  const report = useMemo(() => {
    if (!localReport) return undefined;
    if (!range) return localReport;
    return mergeReports(
      localParts.map((part) => {
        const detail = currentDetail(part.id, detailKey(part.id));
        return detail
          ? withArchive(withoutHarnesses(detail, disabled), archivedDays(part.id), disabled, range)
          : part.report;
      }),
    );
  }, [localReport, localParts, details, states, rangeSince, rangeUntil, detailScope, disabledKey]);
  // A period read prices its models on its own: it can fall back on the built-in prices even when
  // the scan before it downloaded the current ones. Only details shown on the page count.
  const detailFallback = useMemo(
    () => !!range && localParts.some((part) => currentDetail(part.id, detailKey(part.id))?.pricingFallback === true),
    [localParts, details, states, rangeSince, rangeUntil, detailScope],
  );
  // Another AI Usage Radar's files only hold its last full report: no per-model detail of a period.
  const noDetail = !!range && activeKey.split(",").some((id) => id.startsWith("device:") && !hermesFolders[id]);
  const detailError =
    activeKey
      .split(",")
      .map((id) => detailErrors[detailKey(id)])
      .find(Boolean) ?? (noDetail ? noDetailText : undefined);

  const detailReads = useRef(new Set<string>());
  const hermesKey = JSON.stringify(hermesFolders);
  // A Hermes copy read again makes its detail stale, as a scan of this computer's sources does.
  const hermesReadKey = Object.keys(hermesFolders)
    .map((id) => loadedAtOf(states[id]))
    .join(",");
  const [detailRetry, setDetailRetry] = useState(0);
  // The detail waits for a scan to end, failed or not: a failed scan still lets it be asked.
  const scanningKey = activeIds.filter((id) => states[id]?.status === "loading").join(",");
  useEffect(() => {
    if (!rangeSince || !archiveReady) return;
    let cancelled = false;
    void (async () => {
      const detailed = (id: string) => readableKey.split(",").includes(id) || hermesFolders[id] !== undefined;
      for (const id of activeKey.split(",").filter((entry) => entry && detailed(entry))) {
        if (cancelled) return;
        const key = `${id}|${rangeSince}|${rangeUntil ?? ""}|${detailScope}`;
        // Asked again after each scan of the source, so per-model figures follow the totals.
        if (currentDetail(id, key)) continue;
        // Not while the source is scanned: the end of that scan asks for it again anyway. Nor
        // twice at once: at launch, two scans ending close together used to ask up to four times.
        if (statesRef.current[id]?.status === "loading" || detailReads.current.has(key)) continue;
        detailReads.current.add(key);
        const requestedAt = Date.now();
        try {
          const scope = { since: compactDate(rangeSince), until: rangeUntil ? compactDate(rangeUntil) : undefined };
          const hermes = hermesFolders[id];
          const { pricing: nextPricing, ...detail } =
            hermes !== undefined
              ? (await loadDeviceUsage(hermes, offline, scope)).report
              : await loadUsage(
                  id === "windows" ? null : id.slice(4),
                  offline,
                  false,
                  scope,
                  detailScope === "*" ? agentsToScan : [detailScope],
                  folders,
                );
          if (nextPricing) setPricing((current) => ({ ...current, ...nextPricing }));
          setDetails((current) => ({ ...current, [key]: { report: detail, requestedAt } }));
          setDetailErrors(({ [key]: _cleared, ...rest }) => rest);
        } catch (error) {
          setDetailErrors((current) => ({ ...current, [key]: String(error) }));
        } finally {
          detailReads.current.delete(key);
          // A scan that ended during this read made it stale: ask again now that none is running.
          if (requestedAt < loadedAtOf(statesRef.current[id])) setDetailRetry((count) => count + 1);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [rangeSince, rangeUntil, detailScope, activeKey, readableKey, detected, archiveReady, lastScan, scanningKey, offline, agentsToScan, folders, hermesKey, hermesReadKey, detailRetry]);

  return { effectivePeriod, range, localParts, localReport, navReport, resetRtd, resetSpend, report, detailError, detailFallback };
}
