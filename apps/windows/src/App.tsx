import { useEffect, useMemo, useRef, useState } from "react";
import { readPeriod, readSeen, readStoredSelection, setAppLogo, writePeriod, writeSeen, writeSelection, writeSettings } from "./api";
import { DeviceNotices, EmptyPeriod, LimitUsageSection, Pending, QuotaMissing, ReadingLimitSection, SignInNotices, copyIssueText, formatCopiedAt, noUsage } from "./AppNotices";
import { totalBreakdown } from "./aggregate";
import { archivedDays } from "./archive";
import { hasUsage } from "./dailyArchive";
import { copyIssue, deviceOf } from "./devices";
import { EmptyState } from "./EmptyState";
import { errorText } from "./errors";
import { SUBSCRIPTIONS, SUPPORTED_HARNESSES, disabledHarnesses, groupHarnesses, scanAgents } from "./harnesses";
import { setLang, systemLang, t } from "./i18n";
import { monthCost, multiAccountOf, multiSummary } from "./multiAccount";
import { catalogIdOf, planProfile, withPlanProfile } from "./plans";
import { PERIODS, defaultGranularity, periodLabel, type Period } from "./periods";
import { isMonthly, quotaCards, quotaFailure, type QuotaCard } from "./quota";
import { SettingsPage } from "./SettingsPage";
import {
  limitUsageOffReason,
  quotaOffReason,
  quotasActive,
  readingLimitOffReason,
  subscriptionOffReason,
} from "./settingsHints";
import { choiceOf, idsOf, type Selection } from "./selection";
import { OVERVIEW, Sidebar, type DeviceEntry } from "./Sidebar";
import { allSignInEnded, signInAlerts, signInEndedAt } from "./signIn";
import { loadedAtOf, reportOf } from "./sourceState";
import { StatusBar, useAppVersion } from "./StatusBar";
import { pickClaudeAccount, pickSubscription, withAccountSpend } from "./subscription";
import { showPalette } from "./theme";
import { Tooltip } from "./Tooltip";
import { QUOTA_HARNESSES, type ModelPricing, type QuotaHarness, type QuotaReading, type Settings, type SourceId, type SourceState, type TabId, type UpdateSettings, type UsageReport } from "./types";
import { OldAppNotice } from "./OldAppNotice";
import { UpdateDialog } from "./UpdateDialog";
import { useUpdater } from "./updater";
import { useCodexBackfill, useCodexLimitUsage } from "./useCodexHistory";
import { useDesktopPreferences } from "./useDesktopPreferences";
import { useNow } from "./useNow";
import { useDeviceReports } from "./useDeviceReports";
import { sourceReport, usePeriodReports } from "./usePeriodReports";
import { useQuotaReadings } from "./useQuotaReadings";
import { useSourceDiscovery } from "./useSourceDiscovery";
import { useTrayIntegration } from "./useTrayIntegration";
import { useUsageReports } from "./useUsageReports";
import {
  BrandIcon,
  EnvironmentSplit,
  HarnessList,
  Models,
  OverviewIcon,
  Page,
  QuotaIcon,
  MultiSubscriptionCard,
  QuotaSection,
  SpendChart,
  SubscriptionCard,
  Stats,
  TokenBreakdownCard,
  agentLabel,
  asReport,
} from "./views";

export default function App({ initialSettings, onThemeChange }: {
  initialSettings: Settings;
  onThemeChange: (theme: Settings["theme"]) => void;
}) {
  const [settings, setSettings] = useState<Settings>(initialSettings);
  // Set before anything renders: every text and format below reads it.
  const lang = settings.language ?? systemLang();
  setLang(lang);
  const text = t();
  // WSL distributions, detected (and kept running) as the settings ask.
  const detected = useSourceDiscovery(settings.wslRead, settings.wslMode);
  const [pricing, setPricing] = useState<Record<string, ModelPricing>>({});
  const [storedSelection, setStoredSelection] = useState<Selection | null>(readStoredSelection);
  const [distro, setDistro] = useState<string | null>(null);
  const [page, setPage] = useState<string>(OVERVIEW);
  const [showSettings, setShowSettings] = useState(false);
  const [period, setPeriodState] = useState<Period>(readPeriod);
  const setPeriod = (next: Period) => {
    setPeriodState(next);
    writePeriod(next);
  };

  const distros = useMemo(
    () => (settings.wslRead ? (detected?.distros ?? []) : []),
    [settings.wslRead, detected],
  );
  const sourceIds = useMemo<SourceId[]>(
    () => ["windows", ...distros.map((entry) => `wsl:${entry.name}` as SourceId)],
    [distros],
  );
  // Sources that can be read now: a stopped WSL distribution keeps its last report instead.
  const readableIds = useMemo<SourceId[]>(
    () => ["windows", ...distros.filter((entry) => entry.running).map((entry) => `wsl:${entry.name}` as SourceId)],
    [distros],
  );
  const readableKey = readableIds.join(",");

  // Harnesses turned off are not scanned. `seen` remembers every harness that ever had data,
  // so a disabled one stays listed even though a scan no longer reports it.
  const [seen, setSeen] = useState<string[]>(readSeen);
  const disabled = useMemo(() => disabledHarnesses(settings.harnessStates), [settings.harnessStates]);
  const disabledKey = disabled.join(",");
  const scanKey = scanAgents(disabled, seen)?.join(",") ?? "";
  const agentsToScan = useMemo(() => (scanKey ? scanKey.split(",") : undefined), [scanKey]);
  const activeDistro = distros.find((entry) => entry.name === distro) ?? distros[0];
  const hasWsl = distros.length > 0;
  // Other devices (Settings › Other devices) and what the side bar has chosen among every device.
  const devices = settings.devices ?? [];
  const thisName = settings.thisDeviceName ?? text.app.computer;

  // Archive first, then full scans of every readable source.
  const { states: usageStates, archiveReady, refresh, refreshRef, nextScan, autoScans, pricingFallback } = useUsageReports({
    settings,
    readableIds,
    agentsToScan,
    detected,
    setPricing,
  });
  useCodexBackfill({ archiveReady, readableIds, disabled, disabledKey, detected });
  // The other devices are read again with each automatic scan, and with ⟳.
  const deviceReports = useDeviceReports({ devices, offline: settings.offline, archiveReady, tick: autoScans });
  const choice = choiceOf(storedSelection, devices, hasWsl, deviceReports.ids);
  // Without this computer: none of its quotas, subscriptions or sign-ins.
  const deviceOnly = choice.kind === "device" || choice.kind === "others";
  // This computer's environment: Windows alone when WSL is off or absent; otherwise the last one
  // chosen, Computer on first run. Every device counts all of this computer.
  const tab: TabId = choice.kind === "this" ? choice.tab : hasWsl ? "computer" : "windows";
  const select = (next: Selection) => {
    setStoredSelection(next);
    writeSelection(next);
  };
  const states = useMemo<Record<string, SourceState>>(
    () => ({ ...usageStates, ...deviceReports.states }),
    [usageStates, deviceReports.states],
  );
  const deviceIds = deviceReports.ids;
  const allDeviceIds = useMemo(() => Object.values(deviceIds).flat(), [deviceIds]);
  const refreshAll = () => {
    refresh();
    deviceReports.reload();
  };

  // Quotas off, or offline: no read at all; the readings already shown stay with their time.
  const quotasOn = quotasActive(settings);
  const { quotas, quotaErrors, refreshQuotas } = useQuotaReadings({
    readableIds,
    disabled,
    disabledKey,
    quotasOn,
    archiveReady,
    detected,
    refreshRef,
    // Claude Code's weekly resets fall at the same time for every account: see `recordReading`.
    rawHarnesses: multiAccountOf(settings, "claude") ? ["claude"] : [],
  });

  // Background behaviour: the Windows startup entry and closing to the notification area.
  const { autostart, autostartBusy, toggleAutostart } = useDesktopPreferences(settings);

  const updater = useUpdater(settings.autoUpdate, settings.offline);
  const [showUpdate, setShowUpdate] = useState(false);
  // The dialog closes for good when no version is offered any more: it must not come back by
  // itself with the next one found.
  const offered = updater.state.status === "available" || updater.state.status === "installing";
  useEffect(() => {
    if (!offered) setShowUpdate(false);
  }, [offered]);
  const appVersion = useAppVersion();
  // The settings of the moment, for a change computed after an await (a folder check): the
  // settings page that started it may have closed since.
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const updateSettings: UpdateSettings = (change) => {
    const current = settingsRef.current;
    const next = typeof change === "function" ? change(current) : change;
    if (next.theme !== current.theme) onThemeChange(next.theme);
    if (next.palette !== current.palette) {
      showPalette(next.palette);
      void setAppLogo(next.palette).catch(() => undefined);
    }
    settingsRef.current = next;
    setSettings(next);
    writeSettings(next);
  };

  // A source of this computer by its environment; another device's by its name first.
  const label = (id: string) => {
    const deviceId = deviceOf(id);
    if (!deviceId) return id === "windows" ? "Windows" : `WSL · ${id.slice(4)}`;
    const name = devices.find((device) => device.id === deviceId)?.name ?? deviceId;
    const own = id.slice(`device:${deviceId}:`.length);
    return id === `device:${deviceId}` ? name : own === "windows" ? `${name} · Windows` : `${name} · WSL · ${own.slice(4)}`;
  };
  // With every device, this computer's sources take its name too.
  const partLabel = (id: string) => (choice.kind === "all" && !deviceOf(id) ? `${thisName} · ${label(id)}` : label(id));
  const labelsKey = JSON.stringify([thisName, devices.map((device) => device.name)]);
  const activeIds: string[] = idsOf(choice, sourceIds, activeDistro?.name, deviceIds);
  const activeKey = activeIds.join(",");
  // Every source of this tab answered and none has a harness or an archived day: a first launch,
  // or a machine where no supported agent was used yet. A stopped distribution never read yet has
  // nothing to add, so it does not hold the message back (a stopped one with a saved report does).
  // A source read again keeps its last report: the message stays during the refresh instead of an
  // empty dashboard flashing up.
  const answeringIds = activeIds.filter((id) => readableIds.includes(id as SourceId) || states[id]);
  const hasNoData =
    answeringIds.length > 0 &&
    answeringIds.every((id) => {
      const state = states[id];
      const shown = state?.status === "ready" || state?.status === "loading" ? reportOf(state) : undefined;
      return !!shown && !hasUsage(shown, archivedDays(id), disabled);
    });
  const stoppedNames = distros
    .filter((entry) => !entry.running && activeIds.includes(`wsl:${entry.name}`))
    .map((entry) => entry.name);
  // A stopped distribution with a saved report shows old figures; one never read shows none.
  const staleNames = stoppedNames.filter((name) => reportOf(states[`wsl:${name}`]));
  const unreadNames = stoppedNames.filter((name) => !reportOf(states[`wsl:${name}`]));
  const pendingState = states[activeIds[0] ?? "windows"];
  // Another device read without a single source of its own (an empty copy): nothing to wait for.
  const readEmpty =
    deviceOnly &&
    activeIds.length === 0 &&
    (choice.kind === "device"
      ? deviceIds[choice.device.id] !== undefined
      : devices.every((device) => deviceIds[device.id] !== undefined));
  const emptyWhere =
    choice.kind === "all"
      ? text.app.emptyWhereAll
      : choice.kind === "others"
        ? text.app.emptyWhereOthers
        : choice.kind === "device"
          ? text.app.emptyWhereDevice(choice.device.name)
          : text.app.emptyWhere[tab];
  const pendingLabel =
    choice.kind === "all"
      ? text.app.theDevices
      : choice.kind === "others"
        ? text.app.theOtherDevices
        : choice.kind === "device"
        ? label(activeIds[0] ?? `device:${choice.device.id}`)
        : tab === "computer"
          ? text.app.theComputer
          : label(activeIds[0] ?? "windows");
  // A failed read keeps the previous figures on screen; the status bar says it failed.
  const failedId = readableIds.find((id) => states[id]?.status === "error");
  const failedState = failedId ? states[failedId] : undefined;
  const scanError =
    failedId && failedState?.status === "error"
      ? text.app.scanError(label(failedId), errorText(failedState.message))
      : undefined;
  const lastScan = Math.max(
    0,
    ...sourceIds.map((id) => {
      const state = states[id];
      return state?.status === "ready" ? state.loadedAt : 0;
    }),
  );

  // A quota is read in one environment: a tab shows only its own readings, and a source that
  // cannot be read now (WSL stopped) shows none rather than an old value. When several sources
  // are shown together (Computer), only the freshest reading of each harness is kept.
  // A plan known to have no 5-hour session (Claude Ultra) shows none. Each source follows its own
  // plan: Windows and WSL can be signed in to different accounts.
  const noSessionKey = sourceIds
    .flatMap((id) => {
      const report = reportOf(states[id]);
      return QUOTA_HARNESSES.filter((harness) => {
        const sub = report && pickSubscription([report], harness);
        return sub ? (planProfile(harness, sub.plan, sub.pricePerMonth)?.noSession ?? false) : false;
      }).map((harness) => `${id}|${harness}`);
    })
    .join(",");
  const quotaCardsFor = (ids: string[]): QuotaCard[] => {
    const noSession = noSessionKey.split(",");
    const freshest = new Map<string, { source: string; sourceId: string; reading: QuotaReading; noSession: boolean }>();
    for (const id of ids.filter((entry) => readableIds.includes(entry as SourceId))) {
      for (const reading of Object.values(quotas[id] ?? {})) {
        if (disabled.includes(reading.agent)) continue;
        const best = freshest.get(reading.agent);
        if (!best || reading.observedAt > best.reading.observedAt) {
          freshest.set(reading.agent, { source: label(id), sourceId: id, reading, noSession: noSession.includes(`${id}|${reading.agent}`) });
        }
      }
    }
    return quotaCards([...freshest.values()]);
  };
  // Quotas that are no longer read are not shown anywhere: a stale reading looks live. Their
  // history stays in the archive and comes back with the next reading.
  const cards: QuotaCard[] = useMemo(
    () => (quotasOn ? quotaCardsFor(activeIds) : []),
    [quotas, activeKey, readableKey, disabledKey, quotasOn, noSessionKey],
  );
  const accountCards: QuotaCard[] = useMemo(
    () => (quotasOn ? quotaCardsFor(sourceIds) : []),
    [quotas, sourceIds, readableKey, disabledKey, quotasOn, noSessionKey],
  );
  const pageCards = cards.filter((card) => card.harness === page);

  // Accounts declared by hand, per harness. The plan detected on any source fills the first line
  // the first time the switch is turned on.
  const multiHarnesses = QUOTA_HARNESSES.filter((harness) => multiAccountOf(settings, harness));
  const detectedPlans = useMemo(() => {
    const reports = sourceIds.map((id) => reportOf(states[id])).filter((entry): entry is UsageReport => !!entry);
    return Object.fromEntries(
      QUOTA_HARNESSES.map((harness) => {
        const sub = pickSubscription(reports, harness);
        return [harness, sub ? catalogIdOf(harness, sub.plan, sub.pricePerMonth) : null];
      }),
    );
  }, [sourceIds, states]);
  // The month's spend counts every source, whichever tab is open: the setting covers the accounts,
  // not one environment.
  const pageMulti = (page === "claude" || page === "codex") ? multiAccountOf(settings, page) : undefined;
  const multiSources = useMemo(
    () =>
      pageMulti
        ? sourceIds.flatMap((id) => {
            const report = reportOf(states[id]);
            return report ? [{ report, days: archivedDays(id) }] : [];
          })
        : [],
    [pageMulti, sourceIds, states],
  );
  const pageMultiSummary =
    pageMulti && (page === "claude" || page === "codex")
      ? multiSummary(page, pageMulti, monthCost(multiSources, page, disabled, new Date()))
      : undefined;

  // Ages of the quota readings shown in the tooltip and the sidebar, kept current.
  const nowMs = useNow(15_000);
  useTrayIntegration({
    accountCards,
    nowMs,
    trayIcon: settings.trayIcon,
    trayWindow: settings.trayWindow,
    quotasOn,
    lang,
    refresh: refreshAll,
    refreshQuotas,
    multiHarnesses,
  });
  // Screen readers and the WebView's own texts take the page language from `<html lang>`.
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const hermesFolders = useMemo(
    () =>
      Object.fromEntries(
        devices.filter((device) => device.kind === "hermes").map((device) => [`device:${device.id}`, device.folder]),
      ),
    [JSON.stringify(devices)],
  );
  const {
    effectivePeriod,
    range,
    localParts,
    localReport,
    navReport,
    resetRtd,
    resetSpend,
    report,
    detailError,
    detailFallback,
  } =
    usePeriodReports({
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
      label: partLabel,
      labelsKey,
      archiveReady,
      detected,
      lastScan,
      offline: settings.offline,
      agentsToScan,
      folders: settings.dataFolders,
      hermesFolders,
      noDetailText: text.app.deviceNoDetail,
      setPricing,
    });

  const { limitBest, limitAttempted } = useCodexLimitUsage({
    page,
    quotasOn,
    archiveReady,
    disabled,
    disabledKey,
    activeIds,
    activeKey,
    readableIds,
    readableKey,
    lastScan,
  });

  // Plan, price and account meters come from the sources of the open tab, on this computer only:
  // with every device, another computer's plan or account must not stand beside this one's quota.
  const sourceReports = useMemo(
    () =>
      activeIds
        .filter((id) => !deviceOf(id))
        .map((id) => reportOf(states[id]))
        .filter((entry): entry is UsageReport => entry !== undefined),
    [activeKey, states],
  );

  // The quota belongs to the account, so its value counts the spend of every source, whichever
  // tab is open: a stopped WSL distribution counts through its last report.
  const accountReadings = useMemo(
    () =>
      sourceIds.flatMap((id) => {
        const report = reportOf(states[id]);
        return report ? [{ report, at: loadedAtOf(states[id]) }] : [];
      }),
    [sourceIds, states],
  );

  // Only offered with WSL: with Windows alone there is nothing to choose.
  const tabs: { id: TabId; label: string }[] = hasWsl
    ? [
        { id: "computer", label: text.app.computer },
        { id: "windows", label: "Windows" },
        { id: "wsl", label: "WSL" },
      ]
    : [];

  const loading = sourceIds.some((id) => states[id]?.status === "loading");

  // Ctrl+R or F5 does what ⟳ does, Ctrl+Shift+R reads the quotas only. The page itself is never
  // reloaded, which would drop what is on screen.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const reload = event.key === "F5" || (event.ctrlKey && event.key.toLowerCase() === "r");
      if (!reload) return;
      event.preventDefault();
      if (event.repeat) return;
      if (event.ctrlKey && event.shiftKey) {
        if (quotasOn) refreshQuotas(true);
      } else if (!loading) {
        refreshAll();
        if (quotasOn) refreshQuotas(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [refreshQuotas, refresh, deviceReports.reload, quotasOn, loading]);

  // The sidebar always uses the locally filtered report, which lists every harness.
  // A report scanned before a harness was turned off (or from a stopped WSL) may still list it.
  const visibleAgents = navReport?.agents.filter((agent) => !disabled.includes(agent.agent)) ?? [];
  const agentIds = visibleAgents.map((agent) => agent.agent);

  // Remember each harness that shows data, and leave the page of one that was just turned off.
  const detectedNow = useMemo(
    () => [
      ...new Set(
        [...sourceIds, ...allDeviceIds].flatMap((id) => reportOf(states[id])?.agents.map((agent) => agent.agent) ?? []),
      ),
    ],
    [states, sourceIds, allDeviceIds],
  );
  useEffect(() => {
    const fresh = detectedNow.filter((id) => !seen.includes(id) && !disabled.includes(id));
    if (fresh.length === 0) return;
    const next = [...seen, ...fresh].sort();
    setSeen(next);
    writeSeen(next);
  }, [detectedNow, seen, disabledKey]);
  useEffect(() => {
    if (disabled.includes(page)) setPage(OVERVIEW);
  }, [page, disabledKey]);
  const harnessGroups = groupHarnesses(detectedNow, seen, disabled);
  const toggleHarness = (id: string, off: boolean) => {
    const { [id]: _removed, ...rest } = settings.harnessStates;
    updateSettings({ ...settings, harnessStates: off ? { ...rest, [id]: "off" } : rest });
  };
  const subscriptionIds = SUBSCRIPTIONS.filter(
    (id) => agentIds.includes(id) || cards.some((card) => card.harness === id),
  );
  const otherAgents = visibleAgents.filter((agent) => !SUBSCRIPTIONS.includes(agent.agent));
  const weeklyCard = (id: string) => cards.find((card) => card.harness === id);
  // Claude Code and Codex sign-ins to renew in every source read, whatever the tab: the side bar
  // flags them.
  const signIns = quotasOn ? signInAlerts(readableIds, quotas, quotaErrors, nowMs) : [];
  // Another device alone has no quota: this computer's sign-ins are not its concern.
  const shownSignIns = deviceOnly ? [] : signIns;
  const pageErrors = activeIds
    .filter((id) => readableIds.includes(id as SourceId))
    .map((id) => quotaErrors[`${id}|${page}`]);
  // An ended sign-in has its own notice: the usual one gives the other sources' cause, if any
  // (Computer tab), or its own words.
  const pageQuotaFailure = quotaFailure(pageErrors.filter((error) => signInEndedAt(error) === undefined));
  // Every source of the tab lost this quota to an ended sign-in: its own notice says what to do.
  // Any other cause (another source failing, quotas paused or offline) keeps the usual notice.
  const onlySignInEnded = quotasOn && allSignInEnded(pageErrors);
  const selected =
    page === OVERVIEW
      ? null
      : (report?.agents.find((agent) => agent.agent === page) ??
        // A period without usage for this harness: show its exact zero totals.
        (range ? localReport?.agents.find((agent) => agent.agent === page) : undefined));
  const approx = report?.approxDetail ?? false;

  // The settings take the place of the page; choosing a page or an environment leaves them.
  const openPage = (id: string) => {
    setPage(id);
    setShowSettings(false);
  };
  const openSelection = (next: Selection) => {
    select(next);
    setShowSettings(false);
  };

  // Each device's total in the side bar, over the period of the side bar (see `navReport`).
  const navRange = resetRtd ? null : range;
  const costs = useMemo(() => {
    const result = new Map<string, number>();
    for (const id of [...sourceIds, ...allDeviceIds]) {
      const base = reportOf(states[id]);
      if (base) result.set(id, sourceReport(base, archivedDays(id), disabled, navRange).totals.totalCost);
    }
    return result;
  }, [states, sourceIds, allDeviceIds, disabledKey, navRange?.since, navRange?.until]);
  const costOf = (ids: string[]) => ids.reduce((sum, id) => sum + (costs.get(id) ?? 0), 0);
  // A device whose copy is late or could not be read: flagged on its line, and on the page that
  // shows it (alone, or with every device).
  const issueOf = (deviceId: string) => copyIssue(deviceReports.copies[deviceId], nowMs);
  const deviceEntries: DeviceEntry[] = devices.map((device) => {
    const ids = deviceIds[device.id] ?? [];
    const wsl = ids.find((id) => id.includes(":wsl:"));
    const issue = issueOf(device.id);
    return {
      device,
      cost: costOf(ids),
      wsl: wsl?.slice(wsl.indexOf(":wsl:") + 5),
      flag: issue && copyIssueText(device.name, issue),
    };
  });
  const shownIssues = devices
    .filter(
      (device) =>
        choice.kind === "all" || choice.kind === "others" || (choice.kind === "device" && choice.device.id === device.id),
    )
    .flatMap((device) => {
      const issue = issueOf(device.id);
      return issue ? [{ name: device.name, issue }] : [];
    });
  const copiedAt = choice.kind === "device" ? deviceReports.copies[choice.device.id]?.copiedAt : undefined;

  const header = showSettings ? (
    <div className="page-head">
      <h1 className="page-title">{text.app.settings}</h1>
      <p className="muted page-sub">{text.app.settingsSub}</p>
    </div>
  ) : (
    <div className="page-head">
      <h1 className="page-title">
        {page === OVERVIEW ? (
          <>
            <OverviewIcon size={22} /> {text.app.overview}
          </>
        ) : (
          <>
            <BrandIcon agent={page} size={22} /> {agentLabel(page)}
          </>
        )}
      </h1>
      <p className="muted page-sub">
        {choice.kind === "all"
          ? text.app.subAll
          : choice.kind === "others"
            ? text.app.subOthers
            : choice.kind === "device"
            ? `${choice.device.name}${choice.part === "windows" ? " · Windows" : choice.part === "wsl" ? " · WSL" : ""}`
            : tab === "computer"
              ? text.app.subComputer
              : tab === "wsl"
                ? `WSL · ${activeDistro?.name ?? ""}`
                : text.app.subWindows}{" "}
        · {periodLabel(effectivePeriod)}
        {copiedAt != null && ` · ${text.app.copiedOn(formatCopiedAt(copiedAt))}`}
        {period === "rtd" && effectivePeriod === "all" && text.app.rtdNote}
      </p>
    </div>
  );

  return (
    <div className="app">
      <Sidebar
        tabs={tabs}
        tab={tab}
        choice={choice}
        onSelect={openSelection}
        devices={deviceEntries}
        allCost={devices.length > 0 ? costOf([...sourceIds, ...allDeviceIds]) : undefined}
        thisName={thisName}
        thisCost={costOf(sourceIds)}
        distros={distros}
        activeDistro={activeDistro}
        onDistro={setDistro}
        page={page}
        showSettings={showSettings}
        openPage={openPage}
        overviewCost={navReport?.totals.totalCost}
        subscriptionIds={subscriptionIds}
        weeklyCard={weeklyCard}
        costOf={(id) =>
          resetRtd ? resetSpend.get(id) : localReport?.agents.find((entry) => entry.agent === id)?.totalCost
        }
        nowMs={nowMs}
        otherAgents={otherAgents}
        signIns={shownSignIns}
        palette={settings.palette}
      />

      <div className="content">
        <header className="topbar">
          {header}
          <div className="spacer" />
          {!showSettings && (
            <select
              value={period}
              onChange={(event) => setPeriod(event.target.value as Period)}
              aria-label={text.app.periodShown}
            >
              {PERIODS.map((value) => (
                <option key={value} value={value}>
                  {periodLabel(value)}
                </option>
              ))}
            </select>
          )}
          <Tooltip text={text.app.refresh}>
            <button
              className="icon"
              onClick={() => {
                refreshAll();
                if (quotasOn) refreshQuotas(true);
              }}
              disabled={loading}
              aria-label={text.app.refresh}
            >
              {loading ? "…" : "⟳"}
            </button>
          </Tooltip>
          <Tooltip text={showSettings ? text.app.closeSettings : text.app.settings}>
            <button
              className={`icon${showSettings ? " on" : ""}`}
              onClick={() => setShowSettings((value) => !value)}
              aria-label={showSettings ? text.app.closeSettings : text.app.settings}
            >
              ⚙
            </button>
          </Tooltip>
        </header>

        <main>
          <OldAppNotice />
          {showSettings ? (
            <SettingsPage
              settings={settings}
              lang={lang}
              updateSettings={updateSettings}
              quotasOn={quotasOn}
              autostart={autostart}
              autostartBusy={autostartBusy}
              toggleAutostart={toggleAutostart}
              hasDistros={distros.length > 0}
              harnessGroups={harnessGroups}
              toggleHarness={toggleHarness}
              updater={updater}
              appVersion={appVersion}
              openUpdate={() => setShowUpdate(true)}
              detectedPlans={detectedPlans}
            />
          ) : !report ? (
            // A device never read: what went wrong rather than a read that never ends.
            deviceOnly && shownIssues.length > 0 ? (
              <DeviceNotices issues={shownIssues} />
            ) : readEmpty ? (
              <EmptyState
                where={emptyWhere}
                harnesses={SUPPORTED_HARNESSES.map(agentLabel)}
                disabledCount={disabled.length}
              />
            ) : stoppedNames.length > 0 && !pendingState ? (
              <div className="notice">{text.app.wslOffNoData(stoppedNames.join(", "))}</div>
            ) : (
              <Pending state={pendingState} label={pendingLabel} />
            )
          ) : (
            <Page>
              <DeviceNotices issues={shownIssues} />
              {staleNames.length > 0 && <div className="notice">{text.app.wslOffStale(staleNames.join(", "))}</div>}
              {unreadNames.length > 0 && <div className="notice">{text.app.wslOffNoData(unreadNames.join(", "))}</div>}
              {activeIds.length > 1 && localParts.length < activeIds.length - stoppedNames.length && (
                <div className="notice error">{choice.kind === "this" ? text.app.partial : text.app.partialDevices}</div>
              )}
              {page === OVERVIEW && hasNoData ? (
                <EmptyState
                  where={emptyWhere}
                  harnesses={SUPPORTED_HARNESSES.map(agentLabel)}
                  disabledCount={disabled.length}
                />
              ) : page === OVERVIEW && range && noUsage(report.totals.totalTokens, report.totals.totalCost) ? (
                <EmptyPeriod period={periodLabel(effectivePeriod)} />
              ) : page === OVERVIEW ? (
                <>
                  <Stats report={report} label={text.app.allHarnesses} period={periodLabel(effectivePeriod)} />
                  {activeIds.length > 1 && <EnvironmentSplit
                      parts={localParts}
                      byDevice={new Set(activeIds.map((id) => deviceOf(id) ?? "")).size > 1}
                    />}
                  <div className="grid">
                    <SpendChart
                      key={effectivePeriod}
                      report={report}
                      defaultGranularity={defaultGranularity(effectivePeriod)}
                    />
                    <HarnessList report={report} onSelect={setPage} quotaOf={weeklyCard} nowMs={nowMs} />
                  </div>
                  <TokenBreakdownCard breakdown={totalBreakdown(report)} pending={approx} detailError={detailError} />
                  <Models report={report} pricing={pricing} detailError={detailError} />
                </>
              ) : (
                <>
                  {(page === "claude" || page === "codex") && (
                    <SignInNotices alerts={shownSignIns.filter((alert) => alert.harness === page)} nowMs={nowMs} />
                  )}
                  {/* Another device alone: costs and tokens only, no quota nor subscription. */}
                  {(page === "claude" || page === "codex") &&
                    !deviceOnly &&
                    pageCards.length === 0 &&
                    // An ended sign-in is said by its own notice above, with what to do.
                    !onlySignInEnded &&
                    (quotaOffReason(settings) ? (
                      <section className="card">
                        <header className="card-head">
                          <h2>
                            <QuotaIcon harness={page} />
                            {text.app.quotaTitle(agentLabel(page))}
                          </h2>
                        </header>
                        <p className="muted small">{quotaOffReason(settings)}</p>
                      </section>
                    ) : (
                      <QuotaMissing
                        harness={page}
                        tab={tab}
                        wslRunning={activeDistro?.running ?? false}
                        cause={pageQuotaFailure}
                      />
                    ))}
                  {pageCards.map((card) => {
                    // Fable and the reset credits come from the report of the gauges' own source:
                    // Windows and WSL can be signed in to different accounts.
                    const own = card.sourceId ? reportOf(states[card.sourceId]) : undefined;
                    const ownReports = own ? [own] : [];
                    const claude = card.harness === "claude" ? pickClaudeAccount(ownReports) : undefined;
                    const multi = multiHarnesses.includes(card.harness as QuotaHarness);
                    return (
                      <QuotaSection
                        key={card.harness}
                        card={card}
                        resetCredits={pickSubscription(ownReports, card.harness)?.resetCreditsAvailable ?? undefined}
                        scoped={claude?.scoped}
                        scopedAt={claude?.observedAtMs}
                        multi={multi}
                        raw={multi && card.harness === "claude"}
                        readError={card.sourceId ? quotaErrors[`${card.sourceId}|${card.harness}`] : undefined}
                        nowMs={nowMs}
                      />
                    );
                  })}
                  {(page === "claude" || page === "codex") && !deviceOnly && pageMultiSummary && (
                    <MultiSubscriptionCard
                      harness={page}
                      summary={pageMultiSummary}
                      sources={multiSources.length}
                      card={pageCards[0]}
                      quotaReason={quotaOffReason(settings)}
                      nowMs={nowMs}
                    />
                  )}
                  {(page === "claude" || page === "codex") && !deviceOnly && !pageMultiSummary && (
                    <SubscriptionCard
                      harness={page}
                      sub={withPlanProfile(withAccountSpend(pickSubscription(sourceReports, page), accountReadings))}
                      account={pickClaudeAccount(sourceReports)}
                      card={pageCards[0]}
                      offReason={subscriptionOffReason(settings)}
                      nowMs={nowMs}
                    />
                  )}
                  {/* On Codex Free the dashboard's daily figures are not shares of the monthly quota
                      (0.16 % for a day that used 7 % of it): the chart would mislead, so it goes.
                      With no readable source in the tab (WSL off), nothing would ever be read. */}
                  {page === "codex" &&
                    !deviceOnly &&
                    !pageCards.some((card) => isMonthly(card.weekly.window.windowMinutes)) &&
                    (limitUsageOffReason(settings) || activeIds.some((id) => readableIds.includes(id as SourceId))) && (
                    <LimitUsageSection
                      offReason={limitUsageOffReason(settings)}
                      best={limitBest}
                      attempted={limitAttempted}
                      // Said only when sure: every source of the tab was refused for an expired
                      // sign-in. Any other failure keeps the usual words.
                      signInEnded={onlySignInEnded}
                      label={label}
                    />
                  )}
                  {page === "claude" && !deviceOnly && <ReadingLimitSection offReason={readingLimitOffReason(settings)} />}
                  {range && (!selected || noUsage(selected.totalTokens, selected.totalCost)) ? (
                    <EmptyPeriod period={periodLabel(effectivePeriod)} harness={agentLabel(page)} />
                  ) : selected ? (
                    <>
                      <Stats
                        report={asReport(selected, approx)}
                        label={agentLabel(selected.agent)}
                        period={periodLabel(effectivePeriod)}
                      />
                      <SpendChart
                        key={effectivePeriod}
                        report={asReport(selected, approx)}
                        defaultGranularity={defaultGranularity(effectivePeriod)}
                      />
                      <TokenBreakdownCard
                        breakdown={selected.tokenBreakdown}
                        pending={approx}
                        detailError={detailError}
                      />
                      <Models report={asReport(selected, approx)} pricing={pricing} detailError={detailError} />
                    </>
                  ) : (
                    <div className="notice">{text.app.noUsageData(agentLabel(page))}</div>
                  )}
                </>
              )}
            </Page>
          )}
        </main>
        <StatusBar
          loading={loading}
          lastScan={lastScan}
          nextScan={nextScan}
          autoRefresh={settings.refreshMinutes > 0}
          error={scanError}
          errorDetail={failedState?.status === "error" ? failedState.message : undefined}
          offline={settings.offline}
          pricingFallback={pricingFallback || (detailFallback && !settings.offline)}
          update={updater.state}
          onOpenUpdate={() => setShowUpdate(true)}
        />
      </div>
      {showUpdate && (
        <UpdateDialog
          state={updater.state}
          offline={settings.offline}
          onInstall={() => {
            // Installing downloads the release: never in offline mode.
            if (!settings.offline) void updater.install();
          }}
          onClose={() => setShowUpdate(false)}
        />
      )}
    </div>
  );
}
