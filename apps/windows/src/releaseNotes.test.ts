/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { setLang } from "./i18n";
import { changelogVersions, parseNotes, releaseDay, skippedVersions, updateError } from "./releaseNotes";

test("the release day is read from the updater's date or an ISO date", () => {
  assert.equal(releaseDay("2026-11-02 0:30:20.0 +00:00:00"), "2 novembre 2026");
  assert.equal(releaseDay("2026-11-02T00:30:20Z"), "2 novembre 2026");
  assert.equal(releaseDay(undefined), undefined);
});

test("release notes keep their sections and items, without markup", () => {
  const notes = "### Nouveautés\n- Page « À propos »\n- **Resets** en stock\n\n### Retiré\n\n### Corrections\r\n- Barres alignées";
  assert.deepEqual(parseNotes(notes, "fr"), [
    { title: "Nouveautés", items: ["Page « À propos »", "**Resets** en stock"] },
    { title: "Corrections", items: ["Barres alignées"] },
  ]);
});

test("notes without titles are one untitled list; no notes give nothing", () => {
  assert.deepEqual(parseNotes("- Un point\nUne phrase", "fr"), [{ items: ["Un point", "Une phrase"] }]);
  assert.deepEqual(parseNotes(undefined, "fr"), []);
});

test("bilingual notes keep only the block of the chosen language; old ones show whole", () => {
  const notes = "#### English\n### New\n- Language setting\n\n#### Français\n### Nouveautés\n- Réglage de langue";
  assert.deepEqual(parseNotes(notes, "en"), [{ title: "New", items: ["Language setting"] }]);
  assert.deepEqual(parseNotes(notes, "fr"), [{ title: "Nouveautés", items: ["Réglage de langue"] }]);
  assert.deepEqual(parseNotes("### Corrections\n- Un point", "en"), [{ title: "Corrections", items: ["Un point"] }]);
});

test("updater errors are said in the interface language", () => {
  assert.match(updateError("Could not fetch a valid release JSON from the remote"), /aucune version publiée/);
  assert.match(updateError(new Error("error sending request for url")), /injoignable/);
  assert.match(updateError("signature verification failed"), /signature/);
  assert.match(updateError("boom"), /inattendue \(boom\)/);
  setLang("en");
  try {
    assert.match(updateError("error sending request for url"), /cannot be reached/);
    assert.equal(releaseDay("2026-11-02"), "November 2, 2026");
  } finally {
    setLang("fr");
  }
});

const NOTES = "<!-- releases: 0.6.1 0.6.0 0.5.10 0.5.9 0.5.8 0.5.7 -->\n\n### Fixes\n- A fix.";

test("the updates skipped between the installed version and the one offered", () => {
  assert.deepEqual(skippedVersions(NOTES, "0.5.8", "0.6.1"), ["0.5.9", "0.5.10", "0.6.0"]);
  assert.deepEqual(skippedVersions(NOTES, "0.6.0", "0.6.1"), [], "the next version skips nothing");
  assert.deepEqual(skippedVersions("### Fixes\n- A fix.", "0.5.7", "0.6.1"), [], "older notes have no list");
});

test("the hidden list of versions is not shown as a note", () => {
  assert.deepEqual(parseNotes(NOTES, "fr"), [{ title: "Fixes", items: ["A fix."] }]);
});

const CHANGELOG = [
  "# Changelog",
  "Intro text, never shown.",
  "## 0.5.0",
  "#### English",
  "### New",
  "- A switch",
  "#### Français",
  "### Nouveautés",
  "- Un interrupteur",
  "## 0.3.0",
  "### Corrections",
  "- Un correctif",
  "## Unreleased",
  "- Not a version",
].join("\r\n");

test("the version history lists each version newest first, in the chosen language", () => {
  assert.deepEqual(changelogVersions(CHANGELOG, "en"), [
    { version: "0.5.0", sections: [{ title: "New", items: ["A switch"] }] },
  ]);
  assert.deepEqual(changelogVersions(CHANGELOG, "fr"), [
    { version: "0.5.0", sections: [{ title: "Nouveautés", items: ["Un interrupteur"] }] },
    { version: "0.3.0", sections: [{ title: "Corrections", items: ["Un correctif"] }] },
  ]);
});

test("the CHANGELOG built into the app gives every version its notes", () => {
  const changelog = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
  const listed = [...changelog.matchAll(/^## (\d+\.\d+\.\d+)\s*$/gm)].map((match) => match[1]);
  const fr = changelogVersions(changelog, "fr");
  const en = changelogVersions(changelog, "en");
  assert.deepEqual(fr.map((entry) => entry.version), listed);
  assert.equal(en[0].version, listed[0]);
  // The newest entry is this version: the history marks it "Installed".
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const tauri = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
  assert.equal(fr[0].version, pkg.version);
  assert.equal(fr[0].version, tauri.version, "the running app's version, the one the history marks");
  // English has every version from 0.4.0 on, the first one written in both languages.
  assert.ok(listed.includes("0.4.0"));
  assert.ok(en.length >= listed.indexOf("0.4.0") + 1);
  for (const entry of [...fr, ...en]) assert.ok(entry.sections.every((section) => section.items.length > 0));
});
