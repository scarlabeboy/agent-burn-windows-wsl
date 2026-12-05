import { openUrl } from "@tauri-apps/plugin-opener";
import { useState, type KeyboardEvent } from "react";
import { DataFolderSettings } from "./DataFolderSettings";
import { DeviceSettings } from "./DeviceSettings";
import { REFRESH_CHOICES } from "./api";
import { appLogo } from "./appLogo";
import { EnvIcon } from "./EnvIcons";
import { HarnessSettings } from "./HarnessSettings";
import type { groupHarnesses } from "./harnesses";
import { LANG_NAMES, t, type Lang } from "./i18n";
import { MultiAccountSettings } from "./MultiAccountSettings";
import { SettingRow, SettingsCard, Switch } from "./SettingsUi";
import { autoUpdateActive, autoUpdateHint, offlineHint, quotaHint, refreshHint, showsWslCard } from "./settingsHints";
import { Glyph, type GlyphKind } from "./TitleIcons";
import { PALETTES, QUOTA_HARNESSES, type QuotaHarness, type Settings, type TrayWindow, type UpdateSettings, type WslMode } from "./types";
import { checkHint, foundHint } from "./updateHints";
import { REPO_URL, type useUpdater } from "./updater";
import { VersionHistory } from "./VersionHistory";
import { agentLabel } from "./views";

const MELVYNX_URL = "https://github.com/Melvynx/agent-burn";
const DAVID_URL = "https://github.com/DavidSZD/agent-burn";
// The README holds the credits with their licence links; the app may only open GitHub pages.
const CREDITS_URL = `${REPO_URL}#readme`;

/** The tabs of the settings, in order, with the icon shown above each name. */
const TABS = [
  { id: "general", icon: "general" },
  { id: "background", icon: "monitor" },
  { id: "data", icon: "data" },
  { id: "accounts", icon: "subscription" },
  { id: "updates", icon: "updates" },
  { id: "about", icon: "about" },
] as const satisfies readonly { id: string; icon: GlyphKind }[];
type SettingsTab = (typeof TABS)[number]["id"];

// The tab last opened, kept while the app runs: leaving the settings and coming back finds it again.
let lastTab: SettingsTab = "general";

/** The settings page, in place of the open page. Every change goes through `updateSettings`. */
export function SettingsPage({
  settings,
  lang,
  updateSettings,
  quotasOn,
  autostart,
  autostartBusy,
  toggleAutostart,
  hasDistros,
  harnessGroups,
  toggleHarness,
  updater,
  appVersion,
  openUpdate,
  detectedPlans,
}: {
  settings: Settings;
  lang: Lang;
  updateSettings: UpdateSettings;
  quotasOn: boolean;
  autostart: boolean | null;
  autostartBusy: boolean;
  toggleAutostart: (enabled: boolean) => void;
  /** WSL has distributions to read: its card stays while reading is off or kept running. */
  hasDistros: boolean;
  harnessGroups: ReturnType<typeof groupHarnesses>;
  toggleHarness: (id: string, off: boolean) => void;
  updater: ReturnType<typeof useUpdater>;
  appVersion: string;
  openUpdate: () => void;
  /** The catalog plan the CLI detects for each harness, for the first multi-account line. */
  detectedPlans: Partial<Record<QuotaHarness, string | null>>;
}) {
  const text = t();
  const [tab, setTab] = useState<SettingsTab>(lastTab);
  const open = (next: SettingsTab) => {
    lastTab = next;
    setTab(next);
  };
  const names: Record<SettingsTab, string> = {
    general: text.settings.general,
    background: text.settings.background,
    data: text.settings.data,
    accounts: text.settings.accounts,
    updates: text.settings.updates,
    about: text.settings.about,
  };
  // Arrow keys, Home and End move between tabs and open them, as in a tab bar of the system.
  const step = (event: KeyboardEvent, index: number) => {
    const last = TABS.length - 1;
    const target =
      event.key === "ArrowRight" ? (index === last ? 0 : index + 1)
      : event.key === "ArrowLeft" ? (index === 0 ? last : index - 1)
      : event.key === "Home" ? 0
      : event.key === "End" ? last
      : null;
    if (target === null) return;
    event.preventDefault();
    open(TABS[target].id);
    document.getElementById(`set-tab-${TABS[target].id}`)?.focus();
  };
  return (
    <div className="settings">
      <div className="set-tabs" role="tablist" aria-label={text.app.settings}>
        {TABS.map(({ id, icon }, index) => (
          <button
            key={id}
            id={`set-tab-${id}`}
            type="button"
            role="tab"
            aria-selected={tab === id}
            aria-controls="set-panel"
            tabIndex={tab === id ? 0 : -1}
            className={`set-tab${tab === id ? " on" : ""}`}
            onClick={() => open(id)}
            onKeyDown={(event) => step(event, index)}
          >
            <Glyph kind={icon} size={20} />
            <span>{names[id]}</span>
          </button>
        ))}
      </div>

      <div id="set-panel" className="set-panel" role="tabpanel" aria-labelledby={`set-tab-${tab}`}>
        {tab === "general" && (
          <SettingsCard id="general" title={text.settings.general} icon={<Glyph kind="general" size={16} />}>
            <SettingRow title={text.settings.language} description={text.settings.languageHint}>
              <select
                value={lang}
                onChange={(event) => updateSettings({ ...settings, language: event.target.value as Lang })}
              >
                {(Object.keys(LANG_NAMES) as Lang[]).map((value) => (
                  <option key={value} value={value}>
                    {LANG_NAMES[value]}
                  </option>
                ))}
              </select>
            </SettingRow>
            <SettingRow title={text.settings.theme} description={text.settings.themeHints[settings.theme]}>
              <select
                aria-label={text.settings.theme}
                value={settings.theme}
                onChange={(event) => {
                  const theme = event.target.value;
                  if (theme === "system" || theme === "dark" || theme === "light") {
                    updateSettings({ ...settings, theme });
                  }
                }}
              >
                <option value="system">{text.settings.themes.system}</option>
                <option value="dark">{text.settings.themes.dark}</option>
                <option value="light">{text.settings.themes.light}</option>
              </select>
            </SettingRow>
            <SettingRow title={text.settings.palette} description={text.settings.paletteHint}>
              {/* Each theme shows its logo, so its colour is seen before it is chosen. */}
              <div className="palette-picker" role="group" aria-label={text.settings.palette}>
                {PALETTES.map((value) => (
                  <button
                    key={value}
                    type="button"
                    className={value === settings.palette ? "palette-choice on" : "palette-choice"}
                    aria-pressed={value === settings.palette}
                    onClick={() => updateSettings({ ...settings, palette: value })}
                  >
                    <img src={appLogo(value, "small")} alt="" width={32} height={32} />
                    {text.settings.palettes[value]}
                  </button>
                ))}
              </div>
            </SettingRow>
          </SettingsCard>
        )}

        {tab === "background" && (
          <SettingsCard id="background" title={text.settings.background} icon={<Glyph kind="monitor" size={16} />}>
            <SettingRow title={text.settings.autostart} description={text.settings.autostartHint}>
              <Switch
                checked={autostart ?? false}
                disabled={autostart === null || autostartBusy}
                tip={autostartBusy ? text.settings.autostartBusy : undefined}
                label={text.settings.autostart}
                onChange={toggleAutostart}
              />
            </SettingRow>
            <SettingRow title={text.settings.restartOnCrash} description={text.settings.restartOnCrashHint}>
              <Switch
                checked={settings.restartOnCrash}
                label={text.settings.restartOnCrash}
                onChange={(next) => updateSettings({ ...settings, restartOnCrash: next })}
              />
            </SettingRow>
            <SettingRow title={text.settings.tray} description={text.settings.trayHint}>
              <Switch
                checked={settings.closeToTray}
                label={text.settings.tray}
                onChange={(next) => updateSettings({ ...settings, closeToTray: next })}
              />
            </SettingRow>
            <SettingRow
              title={text.settings.trayIcon}
              description={quotasOn ? text.settings.trayIconHint : text.settings.trayIconIdle}
            >
              <select
                aria-label={text.settings.trayIcon}
                value={settings.trayIcon}
                disabled={!quotasOn}
                onChange={(event) => updateSettings({ ...settings, trayIcon: event.target.value as Settings["trayIcon"] })}
              >
                <option value="logo">{text.settings.trayLogo}</option>
                <option value="all">{text.settings.trayAll}</option>
                {QUOTA_HARNESSES.map((harness) => (
                  <option key={harness} value={harness}>
                    {agentLabel(harness)}
                  </option>
                ))}
              </select>
            </SettingRow>
            {settings.trayIcon !== "logo" && (
              <SettingRow title={text.settings.trayWindow} description={text.settings.trayWindowHints[settings.trayWindow]}>
                <select
                  aria-label={text.settings.trayWindow}
                  value={settings.trayWindow}
                  disabled={!quotasOn}
                  onChange={(event) => updateSettings({ ...settings, trayWindow: event.target.value as TrayWindow })}
                >
                  {(["tightest", "session", "weekly"] as TrayWindow[]).map((window) => (
                    <option key={window} value={window}>
                      {text.settings.trayWindows[window]}
                    </option>
                  ))}
                </select>
              </SettingRow>
            )}
          </SettingsCard>
        )}

        {tab === "data" && (
          <>
            {/* The refresh comes first: under the offline switch it would look governed by it, as
                the WSL mode is by its switch, while it keeps going offline. */}
            <SettingsCard id="data" title={text.settings.data} icon={<Glyph kind="data" size={16} />}>
              <SettingRow title={text.settings.refresh} description={refreshHint(settings.refreshMinutes)}>
                <select
                  value={settings.refreshMinutes}
                  onChange={(event) => updateSettings({ ...settings, refreshMinutes: Number(event.target.value) })}
                >
                  <option value={0}>{text.settings.never}</option>
                  {/* A WSL scan with OpenCode takes about 30 s: every minute would read almost
                      nonstop. 1 can come back here if scans get faster. */}
                  {REFRESH_CHOICES.map((minutes) => (
                    <option key={minutes} value={minutes}>
                      {text.settings.everyMinutes(minutes)}
                    </option>
                  ))}
                </select>
              </SettingRow>
              <SettingRow title={text.settings.offline} description={offlineHint(settings.offline)}>
                <Switch
                  checked={settings.offline}
                  label={text.settings.offline}
                  onChange={(next) => updateSettings({ ...settings, offline: next })}
                />
              </SettingRow>
            </SettingsCard>

            <SettingsCard id="harnesses" title={text.app.harness} icon={<Glyph kind="flame" size={16} />}>
              <HarnessSettings groups={harnessGroups} onToggle={toggleHarness} />
              <p className="muted small set-note">{text.settings.harnessNote}</p>
            </SettingsCard>

            <SettingsCard id="folders" title={text.settings.foldersCard} icon={<Glyph kind="data" size={16} />}>
              <DataFolderSettings settings={settings} updateSettings={updateSettings} />
            </SettingsCard>

            <SettingsCard id="devices" title={text.settings.devicesCard} icon={<Glyph kind="monitor" size={16} />}>
              <DeviceSettings settings={settings} updateSettings={updateSettings} />
            </SettingsCard>
          </>
        )}

        {tab === "accounts" && (
          <>
            <SettingsCard id="quotas" title={text.settings.quotasCard} icon={<Glyph kind="subscription" size={16} />}>
              <SettingRow title={text.settings.quotas} description={quotaHint(settings)}>
                <Switch
                  checked={quotasOn}
                  disabled={settings.offline}
                  label={text.settings.quotas}
                  onChange={(next) => updateSettings({ ...settings, quotas: next })}
                />
              </SettingRow>
              {/* Renewal only happens on an online quota reading: without one the switch has no effect. */}
              <SettingRow
                title={text.settings.claudeRenew}
                description={quotasOn ? text.settings.claudeRenewHint : text.settings.claudeRenewIdle}
              >
                <Switch
                  checked={settings.claudeRenew}
                  disabled={!quotasOn}
                  label={text.settings.claudeRenew}
                  onChange={(next) => updateSettings({ ...settings, claudeRenew: next })}
                />
              </SettingRow>
            </SettingsCard>

            <SettingsCard id="multi-account" title={text.settings.multiCard} icon={<Glyph kind="subscription" size={16} />}>
              <MultiAccountSettings settings={settings} updateSettings={updateSettings} detectedPlans={detectedPlans} />
            </SettingsCard>

            {/* Hidden when there is no WSL to turn off; kept while off so it can be turned back on. */}
            {showsWslCard(settings, hasDistros) && (
              <SettingsCard id="wsl" title="WSL" icon={<EnvIcon env="wsl" size={16} />}>
                <SettingRow
                  title={text.settings.wslRead}
                  description={settings.wslRead ? text.settings.wslReadOn : text.settings.wslReadOff}
                >
                  <Switch
                    checked={settings.wslRead}
                    label={text.settings.wslRead}
                    onChange={(next) => updateSettings({ ...settings, wslRead: next })}
                  />
                </SettingRow>
                {/* The mode is kept while reading is off, and greyed out. */}
                <SettingRow title={text.settings.wslModeTitle} description={text.settings.wslModeHints[settings.wslMode]}>
                  <select
                    value={settings.wslMode}
                    disabled={!settings.wslRead}
                    onChange={(event) => updateSettings({ ...settings, wslMode: event.target.value as WslMode })}
                  >
                    {(["auto", "keep"] as WslMode[]).map((mode) => (
                      <option key={mode} value={mode}>
                        {text.settings.wslModes[mode]}
                      </option>
                    ))}
                  </select>
                </SettingRow>
              </SettingsCard>
            )}
          </>
        )}

        {tab === "updates" && (
          <SettingsCard id="updates" title={text.settings.updates} icon={<Glyph kind="updates" size={16} />}>
            <SettingRow title={text.settings.autoUpdate} description={autoUpdateHint(settings.offline)}>
              <Switch
                checked={autoUpdateActive(settings)}
                disabled={settings.offline}
                label={text.settings.autoUpdate}
                onChange={(next) => updateSettings({ ...settings, autoUpdate: next })}
              />
            </SettingRow>
            {/* Checking stays at hand when a version is found: a newer one may follow. */}
            <SettingRow
              title={text.settings.installedVersion(appVersion)}
              description={checkHint(updater.state, updater.checking, updater.checkError, updater.checkedAt, updater.nextAt)}
            >
              <button
                className="btn"
                disabled={settings.offline || updater.checking || updater.state.status === "installing"}
                onClick={() => void updater.checkNow()}
              >
                {text.settings.checkNow}
              </button>
            </SettingRow>
            {(updater.state.status === "available" || updater.state.status === "installing") && (
              <SettingRow
                title={t().update.availableTitle(updater.state.version)}
                description={foundHint(updater.state, settings.offline)}
              >
                <button className="btn primary" onClick={openUpdate}>
                  {text.settings.seeVersion(updater.state.version)}
                </button>
              </SettingRow>
            )}
          </SettingsCard>
        )}
        {tab === "updates" && <VersionHistory lang={lang} appVersion={appVersion} />}

        {tab === "about" && (
          <section className="set-card about">
            <img className="about-logo" src={appLogo(settings.palette, "large")} alt="" width={96} height={96} />
            <h3 className="about-name">AI Usage Radar</h3>
            {appVersion && <p className="muted about-version">{text.settings.version(appVersion)}</p>}
            <p className="about-hint">{text.settings.aboutHint}</p>
            <div className="about-links">
              <button className="btn primary" onClick={() => void openUrl(REPO_URL)}>
                {text.settings.repo}
              </button>
            </div>
            {/* Where the app comes from, and whose logos it shows: below, smaller, apart from the app itself. */}
            <div className="about-more">
              <h4 className="about-sub">{text.settings.origins}</h4>
              <p className="muted small about-credits">{text.settings.originsHint}</p>
              <p className="small about-credits">
                <button className="link" onClick={() => void openUrl(MELVYNX_URL)}>
                  Agent Burn ↗
                </button>
                <span className="muted"> · </span>
                <button className="link" onClick={() => void openUrl(DAVID_URL)}>
                  DavidSZD ↗
                </button>
              </p>
              <h4 className="about-sub">{text.settings.logos}</h4>
              <p className="muted small about-credits">{text.settings.agentLogosHint}</p>
              <p className="muted small about-credits">{text.settings.logosHint}</p>
              <p className="small about-credits">
                <button className="link" onClick={() => void openUrl(CREDITS_URL)}>
                  {text.settings.credits}
                </button>
              </p>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
