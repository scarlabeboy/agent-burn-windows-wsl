# AGENTS.md - AI Usage Radar

Read `README.md` first for the build, release and runtime notes. This file adds agent rules
for changes under `apps/windows/`, the Windows desktop app of this fork. The CLI in `rust/`
comes from Melvynx's Agent Burn and is changed here; `apps/macos/` is Melvynx's macOS app,
kept for now and not built.

## Layout

- `src/`: React + TypeScript UI. `App.tsx` wires the state and lays out the pages; the work
  lives in `use*.ts` hooks (`useUsageReports` scans, `useQuotaReadings` quotas,
  `usePeriodReports` periods and per-model detail, `useCodexHistory`, `useTrayIntegration`,
  `useSourceDiscovery`, `useDesktopPreferences`). `views.tsx` holds the cards; `Sidebar.tsx`,
  `SettingsPage.tsx`, `MultiAccountSettings.tsx`, `QuotaChart.tsx`, `UpdateDialog.tsx`, `StatusBar.tsx`,
  `OldAppNotice.tsx` (the notice while Agent Burn Windows is still installed) their own parts. Pure logic lives
  in small modules (`quota.ts`, `plans.ts`, `multiAccount.ts`, `aggregate.ts`, `periods.ts`, `dailyArchive.ts`,
  `releaseNotes.ts`…) with `*.test.ts` next to them. `i18n/` holds the French and English texts.
- `src-tauri/`: Tauri v2 shell in Rust. `cli.rs` runs the bundled CLI, `sources.rs` lists WSL
  distributions, `archive.rs` stores history, `backfill.rs` rebuilds Codex quota history from
  its session logs, `background.rs` the tray and the startup entry, `registry.rs` the few
  `HKEY_CURRENT_USER` values the app reads and writes, `keepalive.rs` the "Kept running"
  WSL mode, `job.rs` the Windows job that ends every process the app starts with it,
  `migration.rs` the move from Agent Burn Windows (data copy, startup entry, old uninstaller),
  `updates.rs` the fixed folder of the update installers (`%TEMP%\ai-usage-radar\updates`).
- The CLI is Melvynx's, built from `../../rust` by `scripts/prepare-cli.ps1` and bundled as a
  sidecar. The app renders its JSON; usage and costs always come from it. The only logs the
  app parses itself are Codex's session logs, in `backfill.rs`, for the quota history.

## Rules

- Never change the CLI's cost calculation, except for Codex Auto-review. The CLI additions are
  the Codex 5-hour window (`sessionWindow`), each model's rates (`pricing`) in
  `summary --json`, `AI_USAGE_RADAR_NO_RENEW` (no Claude sign-in renewal, unless the user turns
  renewal on), and Codex Auto-review kept under its own name, `codex-auto-review@<model>`,
  priced as the model OpenAI documents for it (`CODEX_AUTO_REVIEW_DOCUMENTED_MODELS` in
  `adapter/codex/parser.rs`: GPT-5.6 Luna from 2026-07-30, GPT-5.4 before; add a row when
  OpenAI announces a change), a short wait between the attempts to save a renewed Claude
  sign-in (`SAVE_RETRY_DELAYS` in `claude/oauth_refresh.rs`), the sign-in file of a WSL
  source rewritten in place to keep its 600 rights (`write_in_place` in
  `claude/credentials.rs`), `pricingFallback` in `summary --json` when the current prices could
  not be downloaded (`refresh_failed` in `pricing.rs`), plus security updates in
  `rust/Cargo.lock`. Upstream changes are no longer merged: take an upstream CLI fix by hand
  when it is needed. The root `LICENSE` is a real MIT file with our copyright line and keeps
  the upstream ones.
- WSL is never woken up, except by the "Kept running" mode the user chooses (`keepalive.rs`):
  list distributions with `wsl -l -q` / `--list --running`, read only running ones, and call
  `%SystemRoot%\System32\wsl.exe`. Never run `wsl --shutdown`.
- The UI is in French and English. Every text goes in `src/i18n/fr.ts` and `src/i18n/en.ts`
  (the English one is typed on the French one, so a missing text breaks the build), read with
  `t()`; numbers and dates use `locale()`. Code, comments and commit messages are in English.
- Use npm (not pnpm) in this folder.
- A change that adds or removes a limitation updates "Known limitations" in `README.md`.
- Info messages stay short: one or two sentences, no file paths or long explanations.
- Tests must not touch the real profile: run them with `LOCALAPPDATA`, `TEMP` and `TMP` pointing
  at a scratch folder. That is not enough for the app itself: WebView2 (and with it the
  settings in `localStorage`) finds its folder through Windows, not `LOCALAPPDATA`. Build the
  app to try with `npx tauri build --debug --no-bundle --config src-tauri/tauri.test.json`
  (its own identifier, so it also runs next to the installed app) and also set
  `WEBVIEW2_USER_DATA_FOLDER` to the scratch folder. Leave the startup switch alone in that
  build: the startup entry name is shared with the installed app.
- The identifier `dev.scarlabeboy.aiusageradar` and `STARTUP_ENTRY` in `background.rs` must not
  change: they locate the data folder and the Windows startup entry. The earlier ones, from
  Agent Burn Windows, are only read by `migration.rs`. Never click "Uninstall the old app" in the
  test build: it opens the uninstaller of the app really installed.
- The startup entry is written in `HKEY_CURRENT_USER` only (`registry.rs`), never through the
  autostart plugin: it tries the whole machine first and gets it when the app runs as an
  administrator, where the uninstaller and the switch no longer see it.

## Validation

```powershell
npx tsc --noEmit
npm test                                    # node:test through esbuild
cargo test --manifest-path src-tauri/Cargo.toml
```

## Releases

Bump the version in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `package.json`,
write its section in `CHANGELOG.md` in both languages: an `#### English` block (`### New`,
`Improvements`, `Fixes`, `Removed`) then an `#### Français` block (`### Nouveautés`,
`Améliorations`, `Corrections`, `Retiré`); the app shows only the block of its language.
Push, then run the "Windows release" workflow. It drafts the release; a person reviews and
publishes it. Never mark a release as a pre-release: the updater reads
`releases/latest`.
