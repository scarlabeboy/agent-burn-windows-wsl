# Builds the CLI in release mode and stages it as the Tauri sidecar.
# Run from anywhere: powershell -File apps/windows/scripts/prepare-cli.ps1
$ErrorActionPreference = "Stop"
$root = Resolve-Path (Join-Path $PSScriptRoot "..\..\..")
Push-Location (Join-Path $root "rust")
try { cargo build --release -p ai-usage-radar --bin ai-usage-radar-cli } finally { Pop-Location }
# A failing native command does not stop the script: never stage an old binary as ready.
if ($LASTEXITCODE -ne 0) { throw "cargo build failed (exit code $LASTEXITCODE)" }
$target = Join-Path $root "apps\windows\src-tauri\binaries"
New-Item -ItemType Directory -Force $target | Out-Null
Copy-Item (Join-Path $root "rust\target\release\ai-usage-radar-cli.exe") `
  (Join-Path $target "ai-usage-radar-cli-x86_64-pc-windows-msvc.exe") -Force
Write-Host "Sidecar ready in $target"
