/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { formatUsd } from "./aggregate";
import { setLang } from "./i18n";
import { formatAge } from "./quota";
import {
  autoUpdateActive,
  limitUsageOffReason,
  quotaHint,
  quotaOffReason,
  quotasActive,
  refreshHint,
  subscriptionOffReason,
  wslSettings,
} from "./settingsHints";
import type { Settings } from "./types";

const base: Settings = {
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

test("offline mode turns quotas and updates off without changing their own setting", () => {
  const offline = { ...base, offline: true };
  assert.equal(quotasActive(offline), false);
  assert.equal(autoUpdateActive(offline), false);
  assert.equal(offline.quotas, true);
  assert.equal(quotasActive(base), true);
  assert.equal(autoUpdateActive(base), true);
  assert.equal(quotasActive({ ...base, quotas: false }), false);
});

test("the quota hint and the missing-quota reason follow the settings", () => {
  assert.match(quotaHint(base), /chaque minute/);
  assert.match(quotaHint({ ...base, quotas: false }), /ni affichés/);
  assert.match(quotaHint({ ...base, offline: true, quotas: false }), /hors ligne/);
  assert.equal(quotaOffReason(base), undefined);
  assert.match(quotaOffReason({ ...base, quotas: false }) ?? "", /désactivée/);
  assert.match(quotaOffReason({ ...base, offline: true }) ?? "", /hors ligne/);
});

test("every quota-based block gives the offline reason first, then the quota switch", () => {
  const off = { ...base, quotas: false };
  const both = { ...off, offline: true };
  for (const reason of [quotaOffReason, subscriptionOffReason, limitUsageOffReason]) {
    assert.equal(reason(base), undefined);
    assert.match(reason(off) ?? "", /lecture des quotas est désactivée/);
    assert.match(reason(both) ?? "", /hors ligne/);
  }
});

test("the usage refresh hint names the interval, or the manual button when it is off", () => {
  assert.equal(refreshHint(5), "Relit les journaux des harness toutes les 5 minutes : continue aussi en mode hors ligne, sauf pour Cursor, lu sur son serveur.");
  assert.match(refreshHint(0), /seulement au démarrage, avec ⟳ ou quand WSL change/);
});

test("hints, amounts and ages follow the chosen language", () => {
  setLang("en");
  try {
    assert.equal(refreshHint(5), "Reads the harness logs again every 5 minutes: keeps going in offline mode too, except for Cursor, read from its server.");
    assert.match(quotaOffReason({ ...base, offline: true }) ?? "", /offline mode/);
    assert.equal(formatUsd(1684.3), "$1,684.30");
    assert.equal(formatAge(2 * 86_400_000), "2 days");
  } finally {
    setLang("fr");
  }
  assert.equal(formatUsd(1684.3).replace(/\s/g, " "), "1 684,30 $US");
  assert.equal(formatAge(2 * 86_400_000), "2 j");
});

test("the WSL switch takes over the old Off mode and keeps the chosen mode", () => {
  assert.deepEqual(wslSettings({}), { wslRead: true, wslMode: "auto" }, "first launch");
  assert.deepEqual(wslSettings({ wslMode: "off" }), { wslRead: false, wslMode: "auto" });
  assert.deepEqual(wslSettings({ wslEnabled: false }), { wslRead: false, wslMode: "auto" });
  assert.deepEqual(wslSettings({ wslMode: "keep" }), { wslRead: true, wslMode: "keep" });
  assert.deepEqual(wslSettings({ wslRead: false, wslMode: "keep" }), { wslRead: false, wslMode: "keep" }, "off keeps the mode");
  assert.deepEqual(wslSettings({ wslRead: true, wslMode: "bogus" }), { wslRead: true, wslMode: "auto" });
});
