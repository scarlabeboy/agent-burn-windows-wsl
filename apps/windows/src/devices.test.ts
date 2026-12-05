/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  STALE_MS,
  UNKNOWN_FORMAT,
  copyIssue,
  deviceData,
  deviceOf,
  deviceSource,
  folderTaken,
  isDay,
  isLate,
  isOwnSource,
  nameProblem,
  newDeviceId,
  readDeviceName,
  readDevices,
  type Device,
} from "./devices";

const pc: Device = { id: "abcd1234", kind: "windows", name: "PC bureau", folder: "D:\\Sync\\PC bureau" };
const vm: Device = { id: "zz99zz99", kind: "hermes", name: "VM Hermes", folder: "E:\\Hermes" };

test("stored devices are checked one by one", () => {
  assert.equal(readDevices(undefined), undefined);
  assert.equal(readDevices({ pc }), undefined, "an object is no list");
  assert.equal(readDevices([]), undefined);
  assert.deepEqual(readDevices([pc, vm]), [pc, vm]);
  assert.deepEqual(
    readDevices([
      { ...pc, name: "  PC   bureau " },
      { ...vm, id: "short" },
      { ...vm, kind: "mac" },
      { ...vm, name: "" },
      { ...vm, name: "x".repeat(31) },
      { ...vm, folder: " " },
      { ...vm, id: "abcd1234" },
      { ...vm, name: "pc BUREAU" },
      { ...vm, folder: "d:\\sync\\pc bureau\\" },
      42,
      null,
      vm,
    ]),
    [pc, vm],
    "damaged entries and repeated ids, names or folders are dropped",
  );
  const many = Array.from({ length: 12 }, (_, index) => ({
    ...pc,
    id: `device${String(index).padStart(2, "0")}`,
    name: `PC ${index}`,
    folder: `D:\\f${index}`,
  }));
  assert.equal(readDevices(many)?.length, 10);
});

test("this computer's name is kept only when usable", () => {
  assert.equal(readDeviceName(undefined), undefined);
  assert.equal(readDeviceName(3), undefined);
  assert.equal(readDeviceName("   "), undefined);
  assert.equal(readDeviceName(" Mon   PC "), "Mon PC");
  assert.equal(readDeviceName("x".repeat(31)), undefined);
});

test("every name of the side bar differs", () => {
  assert.equal(nameProblem(" ", [pc], "Ordinateur"), "empty");
  assert.equal(nameProblem("x".repeat(31), [pc], "Ordinateur"), "long");
  assert.equal(nameProblem("pc  bureau", [pc], "Ordinateur"), "taken");
  assert.equal(nameProblem("ORDINATEUR", [pc], "Ordinateur"), "taken", "this computer's name too");
  assert.equal(nameProblem("PC bureau", [pc], "Ordinateur", pc.id), undefined, "a device keeps its own name");
  assert.equal(nameProblem("Mac", [pc], "Ordinateur"), undefined);
});

test("a folder is used by one device at most", () => {
  assert.ok(folderTaken("d:\\sync\\PC bureau\\", [pc]));
  assert.ok(!folderTaken("D:\\Sync\\PC bureau", [pc], pc.id));
  assert.ok(!folderTaken("D:\\Sync\\Mac", [pc]));
});

test("a new id differs from the others", () => {
  let calls = 0;
  // The first draw repeats pc's id ("abcd1234"), the second does not.
  const draws = "abcd1234abcd1235".split("").map((char) => "abcdefghijklmnopqrstuvwxyz0123456789".indexOf(char) / 36);
  const id = newDeviceId([pc], () => draws[calls++] + 0.001);
  assert.equal(id, "abcd1235");
  assert.match(newDeviceId([]), /^[a-z0-9]{8}$/);
});

test("the sources of a device are named after it", () => {
  assert.equal(deviceSource("abcd1234"), "device:abcd1234");
  assert.equal(deviceSource("abcd1234", "wsl:Ubuntu"), "device:abcd1234:wsl:Ubuntu");
  assert.equal(deviceOf("device:abcd1234:windows"), "abcd1234");
  assert.equal(deviceOf("device:abcd1234"), "abcd1234");
  assert.equal(deviceOf("windows"), undefined);
  assert.equal(deviceOf("wsl:device:abcd1234"), undefined);
  assert.equal(deviceOf("device:abcd12345"), undefined);
});

test("only the other app's own sources count", () => {
  assert.ok(isOwnSource("windows"));
  assert.ok(isOwnSource("wsl:Ubuntu-24.04"));
  assert.ok(!isOwnSource("wsl:"));
  assert.ok(!isOwnSource("device:abcd1234"));
  assert.ok(!isOwnSource("device:abcd1234:windows"));
});

const report = { agents: [], daily: [], models: [], totals: { totalCost: 1, totalTokens: 10 } };
const day = { claude: { "2026-12-01": { tokens: 10, cost: 1 } } };

test("another app's files give its own sources only", () => {
  const data = deviceData("abcd1234", {
    dailyMetrics: { version: 1, sources: { windows: day, "wsl:Ubuntu": day, "device:zz99zz99": day } },
    reportCache: {
      version: 1,
      sources: {
        windows: { report, loadedAt: 5 },
        "device:zz99zz99:windows": { report, loadedAt: 6 },
      },
    },
    modifiedAt: 7,
  });
  assert.deepEqual(Object.keys(data.days), ["device:abcd1234:windows", "device:abcd1234:wsl:Ubuntu"]);
  assert.deepEqual(Object.keys(data.reports), ["device:abcd1234:windows"]);
  assert.equal(data.reports["device:abcd1234:windows"].loadedAt, 5);
  assert.equal(data.copiedAt, 7);
});

test("the report cache is optional, an unknown format is refused", () => {
  const data = deviceData("abcd1234", { dailyMetrics: { version: 1, sources: { windows: day } }, reportCache: null, modifiedAt: null });
  assert.deepEqual(data.reports, {});
  assert.equal(data.copiedAt, null);

  const refused = (files: Parameters<typeof deviceData>[1]) =>
    assert.throws(() => deviceData("abcd1234", files), new RegExp(UNKNOWN_FORMAT));
  refused({ dailyMetrics: { version: 2, sources: {} }, reportCache: null, modifiedAt: 1 });
  refused({ dailyMetrics: { version: 1, sources: [] }, reportCache: null, modifiedAt: 1 });
  refused({ dailyMetrics: { version: 1, sources: { windows: { claude: { "2026-12-01": { tokens: "x" } } } } }, reportCache: null, modifiedAt: 1 });
  refused({ dailyMetrics: { version: 1, sources: {} }, reportCache: { version: 2, sources: {} }, modifiedAt: 1 });
  refused({ dailyMetrics: { version: 1, sources: {} }, reportCache: { version: 1, sources: { windows: { report: {}, loadedAt: 1 } } }, modifiedAt: 1 });
  // Each row of a report counts: one damaged row would break every page.
  const agent = {
    agent: "claude",
    daily: [{ date: "2026-12-01", tokens: 10, cost: 1 }],
    models: [{ model: "opus", percentage: 100, totalCost: 1, totalTokens: 10 }],
    tokenBreakdown: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 },
    totalCost: 1,
    totalTokens: 10,
  };
  const withRows = (changed: Record<string, unknown>) => ({
    dailyMetrics: { version: 1, sources: {} },
    reportCache: { version: 1, sources: { windows: { report: { ...report, agents: [agent], ...changed }, loadedAt: 1 } } },
    modifiedAt: 1,
  });
  deviceData("abcd1234", withRows({ daily: agent.daily, models: agent.models }));
  refused(withRows({ daily: [null] }));
  refused(withRows({ models: [{ model: "opus", totalCost: "1", totalTokens: 10 }] }));
  refused(withRows({ agents: [{ ...agent, daily: [{ date: 1, tokens: 1, cost: 1 }] }] }));
  refused(withRows({ agents: [{ ...agent, tokenBreakdown: { input: 1 } }] }));
  refused(withRows({ totals: { totalCost: 1 } }));
  // A date that is no day of the calendar would break the weekly chart.
  refused(withRows({ daily: [{ date: "bad", tokens: 1, cost: 1 }] }));
  refused(withRows({ agents: [{ ...agent, daily: [{ date: "2026-02-30", tokens: 1, cost: 1 }] }] }));
  refused({ dailyMetrics: { version: 1, sources: { windows: { claude: { "2026-13-01": { tokens: 1, cost: 1 } } } } }, reportCache: null, modifiedAt: 1 });
  // A damaged entry of a source that is not the other app's own does not matter.
  deviceData("abcd1234", {
    dailyMetrics: { version: 1, sources: { "device:zz99zz99": "damaged" } },
    reportCache: null,
    modifiedAt: 1,
  });
});

test("a day is a day of the calendar", () => {
  assert.ok(isDay("2026-12-05"));
  assert.ok(isDay("2028-02-29"));
  assert.ok(!isDay("2026-02-29"));
  assert.ok(!isDay("2026-12-5"));
  assert.ok(!isDay("bad"));
  assert.ok(!isDay(20261205));
});

test("a copy older than two days is late", () => {
  const now = 10 * STALE_MS;
  assert.ok(!isLate(now - STALE_MS, now));
  assert.ok(isLate(now - STALE_MS - 1, now));
  assert.ok(!isLate(null, now), "an unknown date is not said to be late");
});

test("a failed read is flagged before a late copy, and a fresh copy not at all", () => {
  const now = Date.UTC(2026, 11, 5);
  assert.equal(copyIssue(undefined, now), undefined);
  assert.equal(copyIssue({ copiedAt: now - 3600_000 }, now), undefined);
  assert.equal(copyIssue({ copiedAt: null }, now), undefined);
  assert.deepEqual(copyIssue({ copiedAt: now - STALE_MS - 1 }, now), { kind: "late", copiedAt: now - STALE_MS - 1 });
  assert.deepEqual(copyIssue({ copiedAt: now - STALE_MS - 1, problem: "device-not-found" }, now), {
    kind: "problem",
    problem: "device-not-found",
  });
});
