# AI Usage Radar

Formerly Agent Burn Windows. Tauri v2 + React/TypeScript desktop app that reads AI agent usage for native Windows,
for WSL (optional), and for both combined (Computer). It runs the CLI from
`../../rust` (`ai-usage-radar-cli.exe`) as a sidecar and renders its JSON; usage and costs always come from it. The only
logs the app reads itself are Codex's session logs, for the quota history (`backfill.rs`).

The CLI comes from Melvynx's Agent Burn and is changed in this fork: the Codex 5-hour window
(`sessionWindow`) and the end of the Claude sign-in and of the Codex access token
(`signInEndsAt`, `signInEndedAt`) in the quota reading, each model's reference rates
(`pricing`) in `summary --json` and `pricingFallback` when the current prices could not be
downloaded, `AI_USAGE_RADAR_NO_RENEW`, which stops it from renewing the Claude sign-in, a WSL
sign-in file kept private when renewed, extra Claude Code and Codex data folders, an updated
TLS stack, and Codex Auto-review shown under its own name (`codex-auto-review`) instead of the
latest GPT model. Cost calculation is Agent Burn's, except for Auto-review, priced as the model
OpenAI announced for it.

![Overview of Windows and WSL together](docs/overview.jpg)

| Claude Code quota (Windows) | Codex quota (WSL) |
|---|---|
| ![Claude Code quota](docs/claude-quota.jpg) | ![Codex quota in WSL](docs/codex-wsl.jpg) |

| Settings | Notification area |
|---|---|
| ![Settings](docs/settings.jpg) | ![Quota icon and tooltip in the notification area](docs/tray.jpg) |

All devices, with another PC read from copies of its files (Settings › Other devices):

![All devices: this computer and another PC added up](docs/devices.jpg)

## For testers

What the app does on your PC, in short:

- **Runs on** Windows 10 and Windows 11, 64-bit (x64); tested on both. The app needs Microsoft
  Edge WebView2, built into Windows 11 and current Windows 10; the installer downloads it when
  it is missing. WSL is optional.
- **Reads** the usage logs of the coding tools it finds (Claude Code, Codex, OpenCode…) in your
  Windows profile and in WSL distributions that are already running, the plan fields of the
  Claude Code sign-in file, and the expiry date of the Codex sign-in. It never shows or logs a
  sign-in token.
- **Contacts**, with the sign-ins already on the PC: Anthropic and OpenAI for the quotas (every
  minute while **Quota reading** is on), Cursor's server for Cursor's usage (each scan, when
  signed in), GitHub for the model prices at each scan (LiteLLM's list; models.dev only for a
  model missing from it), and GitHub for updates (at startup and every 6 hours).
  **Offline mode** stops all of it (a request already under way finishes).
- **Writes** its history in `%LOCALAPPDATA%\dev.scarlabeboy.aiusageradar`, and the CLI keeps
  its quota cache in `~/.cache/ai-usage-radar/claude-usage.json` (`~/.cache/agent-burn` up to
  0.9.1, left as it is), in the Windows profile and in each WSL distribution it reads. That
  cache is outside the app folder, so it stays after uninstalling; the history goes only if
  the uninstaller's option to delete the app data is ticked. Each CLI run writes its output to `%TEMP%\ai-usage-radar` and removes it
  afterwards; a scan that reads OpenCode in a WSL distribution also copies its database there
  for the run. The installer of each update is downloaded to `%TEMP%\ai-usage-radar\updates`,
  emptied at the next launch. **Start with Windows**, when turned on, adds a startup entry for
  your user only. **Renew the Claude Code sign-in** (off by default) lets the CLI rewrite
  `~/.claude/.credentials.json` when it renews the sign-in.
- **Starts**: WSL is never woken up in the default **Automatic** mode. **Restart after an
  unexpected stop** is on by default: Windows reopens the app in the notification area after a
  crash or a Windows update restart. Starting with Windows is off until you turn it on.
- **Installer**: not code-signed, so SmartScreen or an antivirus may warn about it. Updates are
  only installed when you click Install, and only if signed with the release key. Some antivirus
  programs (seen with Surfshark, not with Windows Defender) may also flag the app or its updates;
  restore the quarantine entry, which brings back every file removed with it. To exclude the app,
  exclude its install folder and `%TEMP%\ai-usage-radar`, which holds the installer of each
  update since AI Usage Radar (Agent Burn Windows used a new temporary folder each time).

## Build the installer

```powershell
powershell -File scripts/prepare-cli.ps1   # builds the CLI and stages the sidecar
npm install
npx tauri build                            # NSIS installer in src-tauri/target/release/bundle/nsis
```

For development run `npx tauri dev` after `prepare-cli.ps1`.

## Releases and updates

The app updates itself from the GitHub releases of this repository: it reads
`releases/latest/download/latest.json` at startup and every 6 hours (never in offline mode), and
only installs a file signed with the release key, whose public half is in `tauri.conf.json`.

To release: set the version (`tauri.conf.json`, `Cargo.toml`, `package.json`), write its section
in `CHANGELOG.md`, push, then run **Actions > Windows release > Run workflow**. The workflow
(`.github/workflows/windows-release.yaml`) builds on a GitHub Windows runner with the key and its
password from the repository secrets `TAURI_SIGNING_PRIVATE_KEY` and
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, runs the tests, and drafts the `v<version>` release with
the installer, its `.sig` and `latest.json`. Publishing the draft makes it the update.

The same release can be built locally:

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = "$env:USERPROFILE\.tauri\agent-burn-windows.key"
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "<password>"
npx tauri build                              # installer and its .sig
& .\scripts\prepare-release.ps1             # release/v<version>: installer, .sig, latest.json, notes.md
```

The notes come from the version's section of `CHANGELOG.md`, written before the build. The
installer, its `.sig` and `latest.json` are the assets of the `v<version>` release, and
`notes.md` is its description. Releases are
not marked as pre-releases: `releases/latest` skips those, and the 0.x version already says the
app is not 1.0 yet.

## Notes

- WSL is optional. The settings only show a WSL card when a distribution exists. Its
  **WSL reading** switch turned off means Windows only: WSL is never queried and the sidebar
  has no environment choice.
  While it is on, the **Reading mode** is **Automatic** (default: a distribution is read when
  it is already running and never woken up) or **Kept running** (the app runs
  `wsl.exe -d <distro> --exec sleep infinity` for each installed distribution while it runs,
  which starts them all; it never runs `wsl --shutdown`). The distributions of Docker,
  Rancher Desktop and Podman are left out. The mode is kept while reading is off.
- Every process the app starts (each CLI run, the processes keeping WSL awake) lives in a
  Windows job that ends them with the app, so a CLI run still going never keeps
  `ai-usage-radar-cli.exe` locked when an update replaces it. The installer removes
  `agent-burn.exe`, the CLI's name up to 0.9.1.
- Distributions are listed with `wsl -l -q` and `wsl --list --running --quiet`, which do not
  start anything; only running ones are read, through `\\wsl.localhost\<distro>`. A stopped
  distribution keeps its last report and is marked as stopped. Every `wsl.exe` call has a
  5 s limit. OpenCode's SQLite database is copied to a temporary folder for each scan that
  reads OpenCode (WAL databases cannot be opened on that share), and removed afterwards.
- The archive (quota history, report cache, daily totals, WSL user names) lives in
  `%LOCALAPPDATA%\dev.scarlabeboy.aiusageradar\archive`, apart from the install
  directory. The daily totals keep each day an online scan reported, so days whose logs a
  harness has since deleted still count. A file that cannot be read is left as it is and
  never written over; one that is not valid JSON is set aside as `<name>.broken-<time>`. A
  report cache with unexpected content starts over: the next scan rebuilds it.
- Subscription quotas use the CLI's quota-only mode. Each tab shows the quotas of its own
  environment (Windows, WSL); the Computer view keeps the freshest reading of each harness.
  The environment is chosen in the sidebar, above the pages.
  Sign-ins (and the Claude plan) are read from the environment's own home directory: a
  Windows without a readable `~/.claude/.credentials.json` shows "quota not read".
- By default the app runs every CLI command with `AI_USAGE_RADAR_NO_RENEW=1`: the CLI never
  renews the Claude sign-in and never writes `~/.claude/.credentials.json`, so it cannot lose a
  rotated token. An expired sign-in is not sent; the Claude quota comes back once Claude Code
  has renewed it. The app itself only reads the plan from that file.
- The **Renew the Claude Code sign-in** setting (off by default, Windows and WSL) leaves that
  variable out, for people who only use the Claude apps, which never renew that file. A
  renewal can then sign out a `claude` command running at the same time. In WSL, the CLI
  rewrites that file in place, so it keeps the owner-only rights Claude Code gave it: a new
  file created from Windows would be readable by every account of the distribution.
- Quota history is kept in the archive while the app runs; Codex history is also rebuilt
  from its session logs.
- Harnesses can be switched off in the settings: they are no longer scanned (`--agents`) and
  disappear from the totals, quotas and tray tooltip, cached reports included.
- Other settings: **Offline mode** (no network call: quotas and updates paused, costs from the
  CLI's built-in prices), **Quota reading** (online every minute, or not at all), **Language**
  (French or English; Windows' language until one is chosen) and **Restart after an
  unexpected stop** (Windows reopens the app in the notification area, with `--background`,
  after a crash, an update or an installer that closed it).
- Each settings section folds from its title; the folded ones are remembered in the
  WebView's storage (`abf.foldedSettings`), like the open tab and period.
- Brand icons come from the Agent Burn macOS app (MIT).
- Some ideas come from [David's Windows fork](https://github.com/DavidSZD/agent-burn) of
  Agent Burn.

## Known limitations

Keep this list up to date when a change adds or removes one.

- Other devices (Settings › Other devices) are read from copies the user makes; the app never
  fetches them, so their figures are only as recent as the last copy. Another PC's
  `daily-metrics.json` and `report-cache.json` hold its daily totals and last full report: a
  period has no per-model detail there, and its quotas are not shown. A Hermes copy is scanned
  with the CLI (`HERMES_HOME` set to a copy in the temp folder), so its per-period detail exists.
- Costs are API-equivalent values from the CLI's price table, not a bill. When the current
  prices cannot be downloaded, the status bar says **Built-in prices**: the costs then use the
  prices built into the version, where recent models may cost $0.
- Codex Auto-review (`codex-auto-review`, the model that checks Codex's actions before allowing
  them) has no rate of its own: it is priced as the model OpenAI announced for it, GPT-5.6 Luna
  since 30 July 2026 (GPT-5.4 before). The logs do not say which model really runs it.
- The same harness used with a subscription and with an API key cannot be told apart: the
  subscription value then also counts the sessions paid through the API.
- Several accounts of one harness cannot be told apart: the CLI reports no account. They can be
  declared by hand (Settings › Accounts); the Subscription card then compares the
  month's API-equivalent spend of every source with the current total of their plans (no
  proration), and the gauges stay those of the account signed in when read. Claude Code accounts
  reset at the same time, so their readings share a series: with several declared, its gauges
  show each reading as measured, without the half-hour hold of a jump.
- Quotas are read for Claude Code and Codex only. Cursor's usage and other harness
  subscriptions (OpenCode Go…) are not shown, even though the CLI reads Cursor's.
- "Since the reset day" counts the whole day of the reset, and applies only to subscriptions
  whose quota is read.
- Claude quota history only covers the time the app runs; Codex history is also rebuilt from
  its session logs.
- Per-model quotas and extra credits only show when the account's API returns them.
- The Claude quota needs `~/.claude/.credentials.json`, which only Claude Code's `claude`
  command stores; the Claude desktop app alone does not. Install Claude Code, run `claude` once
  to sign in and, if you then only use the Claude apps, turn on **Renew the Claude Code
  sign-in**.
- Even renewed, a Claude Code sign-in has an end: the `refreshTokenExpiresAt` that Claude Code
  stores with it (four weeks or so after `/login`, as seen so far). The renewals seen so far
  leave it unchanged; one that returned a new end would move it. After it, Anthropic refuses
  every renewal and the quota stops once the access token expires, within a few hours; only
  `claude`, then `/login`, in that environment brings it back. The CLI's quota mode gives that
  date with each reading (`signInEndsAt`), and answers `signInEndedAt` instead of a failure once
  the date and the access token have both passed and no recent reading is cached (never in
  offline mode). The app warns on the Claude Code page and in the sidebar during the three days
  before, then says the sign-in expired. The warning comes with a reading: a sign-in file
  without that date, or a quota that cannot be read, gets none.
- The Codex access token lasts about ten days from its last renewal, and only Codex renews it:
  when it starts, once that renewal is eight days old. The CLI never renews it. An environment
  where Codex is not started in time (often a WSL distribution) loses its quota until `codex`
  is started there again, or `codex login` if that is refused. The CLI reads the token's own
  expiry, locally, without sending or showing it: `signInEndsAt` with each reading,
  `signInEndedAt` once it has passed and the quota is refused (never in offline mode). The app
  warns on the Codex page and in the sidebar during the two days before (earlier, starting
  Codex would not renew it yet), then says the sign-in expired.
- A Claude subscription that has ended is not shown as Free: the sign-in file keeps the old plan
  and Anthropic only refuses the quota, so the app says the quota and plan are not read.
- The daily archive only keeps days an online scan saw: logs deleted before that are lost.
- A day whose logs are only partly deleted counts what is left: the scan is the truth for the
  days it reports, so a lower figure (a CLI that stops counting something twice) is not held back.
- A stopped WSL distribution keeps its last report; one never read has no data. An online WSL
  scan takes about 30 s.
- The remembered WSL user name of a distribution is never checked again.
- The installer is not code-signed, so Windows SmartScreen or an antivirus may warn about it.
  Updates are still checked against the release key.
- The colour theme changes the logo in the window, its title bar, its taskbar button and the
  notification area (when it shows the logo rather than a quota). The exe, the Start menu and a
  taskbar pin keep the blue icon Windows takes from the exe. A pinned app keeps one button, which
  shows the pin's blue icon, whether it was pinned from the Start menu or from its button; after
  it is unpinned, the button stays blue until the app is restarted.
