import { useState } from "react";
import { formatUsd } from "./aggregate";
import { readFolded, writeFolded } from "./api";
import { deviceIcon } from "./DeviceSettings";
import type { Device } from "./devices";
import { EnvIcon } from "./EnvIcons";
import { t } from "./i18n";
import type { QuotaCard } from "./quota";
import { QuotaPills } from "./QuotaPills";
import { signInText, worstSignIn, type SignInAlert } from "./signIn";
import { Glyph } from "./TitleIcons";
import { appLogo } from "./appLogo";
import type { Choice, Selection } from "./selection";
import type { AgentReport, Distro, Palette, TabId } from "./types";
import { BrandIcon, OverviewIcon, agentLabel } from "./views";

export const OVERVIEW = "overview";

/** Another device in the side bar, with its total over the period shown. */
export interface DeviceEntry {
  device: Device;
  cost: number;
  /** Its WSL distribution, when it has one: its Windows and WSL parts can then be chosen apart. */
  wsl?: string;
  /** What is wrong with its copy (late, or not read), flagged by a clock beside its name. */
  flag?: string;
}

/** The fold of "Other devices", kept for the next launch with the settings sections' folds. */
const DEVICES_FOLD = "sidebar-devices";

const usd = (cost: number | undefined) => (cost !== undefined ? formatUsd(cost) : "");

/** An orange clock beside a device's name, as for a sign-in to renew; its text says what is wrong. */
const CopyFlag = ({ text }: { text: string }) => (
  <span className="nav-flag warn" title={text}>
    <Glyph kind="clock" size={13} />
    <span className="sr-only">{text}</span>
  </span>
);

/**
 * The side bar: the devices (every device, the other ones, this computer and its environments),
 * the overview, subscriptions with their quotas, other harnesses. Without another device, this
 * computer's environments alone, as before.
 */
export function Sidebar({
  tabs,
  tab,
  choice,
  onSelect,
  devices,
  allCost,
  thisName,
  thisCost,
  distros,
  activeDistro,
  onDistro,
  page,
  showSettings,
  openPage,
  overviewCost,
  subscriptionIds,
  weeklyCard,
  costOf,
  nowMs,
  otherAgents,
  signIns,
  palette,
}: {
  tabs: { id: TabId; label: string }[];
  /** This computer's environment, coloured only when this computer is chosen. */
  tab: TabId;
  choice: Choice;
  onSelect: (selection: Selection) => void;
  devices: DeviceEntry[];
  allCost: number | undefined;
  thisName: string;
  thisCost: number | undefined;
  distros: Distro[];
  activeDistro: Distro | undefined;
  onDistro: (name: string) => void;
  page: string;
  showSettings: boolean;
  openPage: (id: string) => void;
  overviewCost: number | undefined;
  subscriptionIds: string[];
  weeklyCard: (id: string) => QuotaCard | undefined;
  /** The spend shown beside a subscription, over the period or since its reset day. */
  costOf: (id: string) => number | undefined;
  nowMs: number;
  otherAgents: AgentReport[];
  /** Claude Code and Codex sign-ins to renew, flagged beside their name; the page says where and how. */
  signIns: SignInAlert[];
  /** The logo follows the colour theme. */
  palette: Palette;
}) {
  const text = t();
  const [folded, setFolded] = useState(() => readFolded().includes(DEVICES_FOLD));
  const toggleFold = () => {
    writeFolded(DEVICES_FOLD, !folded);
    setFolded(!folded);
    // A device chosen in the list would be hidden: the other devices together are chosen instead.
    if (!folded && choice.kind === "device") onSelect("others");
  };
  const flagged = devices
    .map((entry) => entry.flag)
    .filter(Boolean)
    .join(" ");
  const envButton = (id: TabId, label: string) => (
    <button
      key={id}
      className={`nav env${choice.kind === "this" && tab === id ? " on" : ""}`}
      onClick={() => onSelect(id)}
    >
      <span className="nav-icon">
        <EnvIcon env={id} distro={id === "wsl" ? activeDistro?.name : undefined} />
      </span>
      <span className="nav-label">{label}</span>
    </button>
  );
  const distroSelect = choice.kind === "this" && tab === "wsl" && distros.length > 1 && (
    <select
      className="nav-select"
      value={activeDistro?.name}
      title={activeDistro?.name}
      onChange={(event) => onDistro(event.target.value)}
      aria-label={text.app.wslDistro}
    >
      {distros.map((entry) => (
        <option key={entry.name}>{entry.name}</option>
      ))}
    </select>
  );
  return (
    <aside className="sidebar">
      <div className="brand-row">
        <img className="brand-icon" src={appLogo(palette, "small")} alt="" width={24} height={24} />
        <strong>AI Usage Radar</strong>
      </div>

      <nav className="sidebar-nav">

        {devices.length === 0 ? (
          tabs.length > 0 && (
            <>
              <div className="nav-group">{text.app.environment}</div>
              {/* The computer on its own line, then its two parts, Windows and WSL, side by side. */}
              <div className="nav-row">{envButton(tabs[0].id, tabs[0].label)}</div>
              <div className="nav-row nav-pair">{tabs.slice(1).map((entry) => envButton(entry.id, entry.label))}</div>
              {distroSelect}
            </>
          )
        ) : (
          <>
            <div className="nav-group">{text.app.devices}</div>
            <button className={`nav env device${choice.kind === "all" ? " on" : ""}`} onClick={() => onSelect("all")}>
              <span className="nav-icon">
                <Glyph kind="devices" size={16} />
              </span>
              <span className="nav-label">{text.app.allDevices}</span>
              <span className="nav-value">{usd(allCost)}</span>
            </button>
            {/* The other devices in a card of their own, outlined in the accent while it holds the
                choice. The line chooses them together; its chevron, a button laid over the place
                of its icon, only folds or unfolds their list. */}
            <div className={`nav-card${choice.kind === "others" || choice.kind === "device" ? " has" : ""}`}>
              <div className="nav-fold-row">
                <button
                  className={`nav env device sub${choice.kind === "others" ? " on" : ""}`}
                  onClick={() => onSelect("others")}
                >
                  <span className="nav-line">
                    <span className="nav-icon" />
                    <span className="nav-label">{text.app.otherDevices}</span>
                    <span className="nav-value">{usd(devices.reduce((sum, entry) => sum + entry.cost, 0))}</span>
                  </span>
                  <span className="nav-line nav-quota nav-fold-note">
                    {text.app.deviceCount(devices.length)}
                    {/* Folded, the group says that one of its devices needs a look. */}
                    {folded && flagged && <CopyFlag text={flagged} />}
                  </span>
                </button>
                {/* The settings cards' chevron in a pill of the theme's accent: down while the list is
                    open, right while folded. */}
                <button
                  className={`nav-fold${folded ? " folded" : ""}${choice.kind === "others" ? " on" : ""}`}
                  aria-expanded={!folded}
                  aria-label={folded ? text.app.showDevices : text.app.hideDevices}
                  title={folded ? text.app.showDevices : text.app.hideDevices}
                  onClick={toggleFold}
                >
                  <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              </div>
              {/* Each device apart, under a rule, with its two parts when it is chosen. */}
              {!folded && (
                <div className="nav-card-list">
                  {devices.map(({ device, cost, wsl, flag }) => {
                    const here = choice.kind === "device" && choice.device.id === device.id;
                    const part = here ? choice.part : undefined;
                    return (
                      <div className="nav-card-item" key={device.id}>
                        <button
                          className={`nav env device nav-sub${here && !part ? " on" : ""}`}
                          onClick={() => onSelect(`device:${device.id}`)}
                        >
                          <span className="nav-icon">{deviceIcon(device.kind)}</span>
                          <span className="nav-label" title={device.name}>
                            {device.name}
                          </span>
                          {flag && <CopyFlag text={flag} />}
                          <span className="nav-value">{usd(cost)}</span>
                        </button>
                        {/* Its two parts only while it is chosen: the list stays short. */}
                        {here && wsl !== undefined && (
                          <div className="nav-row nav-pair nav-sub">
                            {(["windows", "wsl"] as const).map((env) => (
                              <button
                                key={env}
                                className={`nav env${part === env ? " on" : ""}`}
                                onClick={() => onSelect(`device:${device.id}:${env}`)}
                              >
                                <span className="nav-icon">
                                  <EnvIcon env={env} distro={env === "wsl" ? wsl : undefined} />
                                </span>
                                <span className="nav-label">{env === "windows" ? "Windows" : "WSL"}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            {/* This computer last, just above the pages, in a frame tinted with the accent: the
                device in use reads first. */}
            <div className={`nav-frame current${choice.kind === "this" ? " has" : ""}`}>
              <div className="nav-frame-title">{text.app.currentDevice}</div>
              <button
                className={`nav env device${choice.kind === "this" && (tab === "computer" || tabs.length === 0) ? " on" : ""}`}
                onClick={() => onSelect("computer")}
              >
                <span className="nav-icon">
                  <EnvIcon env="computer" />
                </span>
                <span className="nav-label" title={thisName}>
                  {thisName}
                </span>
                <span className="nav-value">{usd(thisCost)}</span>
              </button>
              {tabs.length > 0 && (
                <div className="nav-row nav-pair">{tabs.slice(1).map((entry) => envButton(entry.id, entry.label))}</div>
              )}
              {distroSelect}
            </div>
          </>
        )}

        <div className="nav-group">{text.app.view}</div>
        <button className={`nav${page === OVERVIEW && !showSettings ? " on" : ""}`} onClick={() => openPage(OVERVIEW)}>
          <OverviewIcon />
          <span className="nav-label">{text.app.overview}</span>
          <span className="nav-value">{overviewCost !== undefined ? formatUsd(overviewCost) : ""}</span>
        </button>

        {subscriptionIds.length > 0 && <div className="nav-group">{text.app.subscriptions}</div>}
        {subscriptionIds.map((id) => {
          const quota = weeklyCard(id);
          const cost = costOf(id);
          const flag = id === "claude" || id === "codex" ? worstSignIn(signIns, id) : undefined;
          const hint = flag ? signInText(flag, nowMs) : undefined;
          // The spend line matches every harness; the weekly quota goes below it, only while read.
          return (
            <button
              key={id}
              className={`nav sub${page === id && !showSettings ? " on" : ""}`}
              onClick={() => openPage(id)}
            >
              <span className="nav-line">
                <BrandIcon agent={id} />
                <span className="nav-label">
                  {agentLabel(id)}
                  {flag && hint && (
                    <span
                      className={`nav-flag ${flag.state === "ended" ? "bad" : "warn"}`}
                      title={`${hint.title} ${hint.body}`}
                    >
                      <Glyph kind={flag.state === "ended" ? "alert" : "clock"} size={13} />
                      <span className="sr-only">{hint.title}</span>
                    </span>
                  )}
                </span>
                <span className="nav-value">{cost !== undefined ? formatUsd(cost) : ""}</span>
              </span>
              {quota && <QuotaPills quota={quota} nowMs={nowMs} className="nav-line nav-quota" />}
            </button>
          );
        })}

        {otherAgents.length > 0 && <div className="nav-group">{text.app.harness}</div>}
        {otherAgents.map((agent) => (
          <button
            key={agent.agent}
            className={`nav${page === agent.agent && !showSettings ? " on" : ""}`}
            onClick={() => openPage(agent.agent)}
          >
            <BrandIcon agent={agent.agent} />
            <span className="nav-label">{agentLabel(agent.agent)}</span>
            <span className="nav-value">{formatUsd(agent.totalCost)}</span>
          </button>
        ))}
      </nav>
    </aside>
  );
}
