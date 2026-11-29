/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { SIGN_IN_WARN_MS, signInAlerts, signInEndedAt, worstSignIn } from "./signIn";
import type { QuotaReading } from "./types";

const NOW = 1_800_000_000_000;
const reading = (signInEndsAt?: number): QuotaReading => ({
  agent: "claude",
  observedAt: NOW,
  window: { windowMinutes: 10080, usedPercent: 10, elapsedPercent: 20 } as QuotaReading["window"],
  ...(signInEndsAt !== undefined ? { signInEndsAt } : {}),
});

test("an ended sign-in is read from the quota error, with its date", () => {
  assert.equal(signInEndedAt("claude-sign-in-ended:1764356310000"), 1_764_356_310_000);
  assert.equal(signInEndedAt("agent-burn exited with exit code: 1"), undefined);
  assert.equal(signInEndedAt("claude-sign-in-ended:soon"), undefined);
  assert.equal(signInEndedAt("claude-sign-in-ended:-1"), undefined);
  assert.equal(signInEndedAt("claude-sign-in-ended:9000000000000000"), undefined);
  assert.equal(signInEndedAt(undefined), undefined);
});

test("a sign-in is flagged three days before its end, and once past it", () => {
  const quotas = {
    windows: { claude: reading(NOW + SIGN_IN_WARN_MS + 60_000) },
    "wsl:Ubuntu": { claude: reading(NOW + 2 * 86_400_000) },
    "wsl:Debian": { claude: reading(NOW - 60_000) },
    "wsl:Arch": { claude: reading() },
    "wsl:Kali": { claude: reading(-9e15) },
  };
  const ids = ["windows", "wsl:Ubuntu", "wsl:Debian", "wsl:Arch", "wsl:Kali"] as const;
  const alerts = signInAlerts([...ids], quotas, {}, NOW);
  assert.deepEqual(
    alerts.map((alert) => `${alert.sourceId} ${alert.state}`),
    ["wsl:Ubuntu soon", "wsl:Debian over"],
  );
});

test("a refused read wins over the reading still shown, and is flagged first", () => {
  const quotas = {
    windows: { claude: reading(NOW + 86_400_000) },
    "wsl:Ubuntu": { claude: reading(NOW + 3_600_000) },
  };
  const errors = { "windows|claude": "claude-sign-in-ended:1700000000000" };
  const alerts = signInAlerts(["wsl:Ubuntu", "windows"], quotas, errors, NOW);
  assert.deepEqual(
    alerts.map((alert) => alert.state),
    ["soon", "ended"],
  );
  assert.equal(worstSignIn(alerts)?.sourceId, "windows");
  assert.equal(worstSignIn(alerts)?.endsAt, 1_700_000_000_000);
  assert.equal(worstSignIn([]), undefined);
});
