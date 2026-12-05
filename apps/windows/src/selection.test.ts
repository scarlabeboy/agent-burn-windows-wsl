/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Device } from "./devices";
import { choiceOf, idsOf, readSelection } from "./selection";

const office: Device = { id: "office01", kind: "windows", name: "PC bureau", folder: "D:\\copies\\office" };
const vm: Device = { id: "hermes01", kind: "hermes", name: "VM Hermes", folder: "D:\\copies\\vm" };
const deviceIds = {
  office01: ["device:office01:windows", "device:office01:wsl:Ubuntu", "device:office01:wsl:Debian"],
  hermes01: ["device:hermes01"],
};

test("a stored selection is kept only when this version knows it", () => {
  assert.equal(readSelection("computer"), "computer");
  assert.equal(readSelection("all"), "all");
  assert.equal(readSelection("others"), "others");
  assert.equal(readSelection("device:office01"), "device:office01");
  assert.equal(readSelection("device:office01:wsl"), "device:office01:wsl");
  assert.equal(readSelection("device:office01:mac"), null);
  assert.equal(readSelection("device:OFFICE01"), null);
  assert.equal(readSelection(null), null);
});

test("a removed device or 'all' without devices falls back to this computer", () => {
  assert.deepEqual(choiceOf("device:gone0000", [office], true), { kind: "this", tab: "computer" });
  assert.deepEqual(choiceOf("all", [], true), { kind: "this", tab: "computer" });
  assert.deepEqual(choiceOf("all", [office], true), { kind: "all" });
  assert.deepEqual(choiceOf("others", [], true), { kind: "this", tab: "computer" });
  assert.deepEqual(choiceOf("others", [office], true), { kind: "others" });
  assert.deepEqual(choiceOf(null, [office], true), { kind: "this", tab: "computer" });
  // Without WSL, this computer is Windows alone.
  assert.deepEqual(choiceOf("wsl", [], false), { kind: "this", tab: "windows" });
});

test("only another Windows computer has two parts", () => {
  assert.deepEqual(choiceOf("device:office01:wsl", [office], true), { kind: "device", device: office, part: "wsl" });
  assert.deepEqual(choiceOf("device:hermes01:windows", [vm], true), { kind: "device", device: vm });
  // A part the copy no longer has gives the whole device; before the first read, the part stays.
  const windowsOnly = { office01: ["device:office01:windows"] };
  assert.deepEqual(choiceOf("device:office01:wsl", [office], true, windowsOnly), { kind: "device", device: office });
  assert.deepEqual(choiceOf("device:office01:windows", [office], true, windowsOnly), {
    kind: "device",
    device: office,
    part: "windows",
  });
});

test("each choice shows its own sources", () => {
  const thisIds = ["windows", "wsl:Ubuntu"];
  assert.deepEqual(idsOf({ kind: "this", tab: "computer" }, thisIds, "Ubuntu", deviceIds), thisIds);
  assert.deepEqual(idsOf({ kind: "this", tab: "wsl" }, thisIds, "Ubuntu", deviceIds), ["wsl:Ubuntu"]);
  assert.deepEqual(idsOf({ kind: "this", tab: "wsl" }, ["windows"], undefined, deviceIds), []);
  assert.deepEqual(idsOf({ kind: "all" }, thisIds, "Ubuntu", deviceIds), [
    ...thisIds,
    ...deviceIds.office01,
    ...deviceIds.hermes01,
  ]);
  // The other devices together: every device but this computer.
  assert.deepEqual(idsOf({ kind: "others" }, thisIds, "Ubuntu", deviceIds), [...deviceIds.office01, ...deviceIds.hermes01]);
  assert.deepEqual(idsOf({ kind: "device", device: office }, thisIds, "Ubuntu", deviceIds), deviceIds.office01);
  assert.deepEqual(idsOf({ kind: "device", device: office, part: "windows" }, thisIds, "Ubuntu", deviceIds), [
    "device:office01:windows",
  ]);
  assert.deepEqual(idsOf({ kind: "device", device: office, part: "wsl" }, thisIds, "Ubuntu", deviceIds), [
    "device:office01:wsl:Ubuntu",
    "device:office01:wsl:Debian",
  ]);
  assert.deepEqual(idsOf({ kind: "device", device: vm }, thisIds, "Ubuntu", deviceIds), ["device:hermes01"]);
  // A WSL distribution called "windows" is not the Windows part.
  const odd = { office01: ["device:office01:windows", "device:office01:wsl:windows"] };
  assert.deepEqual(idsOf({ kind: "device", device: office, part: "windows" }, thisIds, "Ubuntu", odd), [
    "device:office01:windows",
  ]);
  assert.deepEqual(idsOf({ kind: "device", device: office, part: "wsl" }, thisIds, "Ubuntu", odd), [
    "device:office01:wsl:windows",
  ]);
});
