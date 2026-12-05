# AGENTS.md

AI Usage Radar (formerly Agent Burn Windows): a Windows/WSL fork of Melvynx's Agent Burn. Read `README.md` for
what the app does, what it reads and sends, and how it is installed.

## Layout

- `apps/windows/`: the Windows app (Tauri v2, React, TypeScript), the only thing built and
  released here. Its rules for code, tests and releases are in `apps/windows/AGENTS.md`:
  read them before changing it.
- `rust/`: the CLI, `ai-usage-radar-cli`, from Melvynx's Agent Burn and changed in this fork. The app builds
  it with `apps/windows/scripts/prepare-cli.ps1` and ships it as a sidecar. The changes this
  fork allows in it are listed in `apps/windows/AGENTS.md`; `rust/crates/ai-usage-radar/src/adapter/AGENTS.md`
  describes the harness readers.
- `apps/macos/`: Melvynx's macOS app, kept as a possible base for a future macOS app. It is
  not built, tested or released here.
- `.github/`: contributing and security notes, issue templates, and the "Windows release"
  workflow, the only workflow in use.
- `.cargo/config.toml` and `rust-toolchain.toml`: read by cargo and rustup when building `rust/`.
- `flake.lock` and `ai-usage-radar.example.json`, left from upstream's tooling, are still read by
  the CLI: its build takes the LiteLLM revision of the embedded prices from `flake.lock` (when
  `AI_USAGE_RADAR_PRICING_JSON_PATH` is not set), and a CLI test checks the example config.

## Rules

- Code, comments, commits and GitHub texts are in English.
- Upstream changes are no longer merged. Take an upstream CLI fix by hand when it is needed.
- Do what has been asked, nothing more.
