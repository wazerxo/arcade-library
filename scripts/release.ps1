# Builds a signed Arcade release and publishes it on GitHub, where installed copies of Arcade find it.
#
#   powershell -File scripts\release.ps1 -Version 0.2.0 -Notes "What changed"            # build only, into release\
#   powershell -File scripts\release.ps1 -Version 0.2.0 -Notes "What changed" -Publish   # build and publish
#
# Needs: the signing key in %USERPROFILE%\.tauri\arcade-updater.key (keep a backup: without it, installed
# copies can never be updated again), and the GitHub CLI logged in (gh auth login) for -Publish.
param(
  [Parameter(Mandatory)][string]$Version,
  [string]$Notes = "",
  [string]$Repo = "wazerxo/arcade-library",
  [switch]$Publish
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw "Version must look like 1.2.3" }

$key = Join-Path $env:USERPROFILE '.tauri\arcade-updater.key'
if (-not (Test-Path $key)) { throw "Signing key not found at $key" }
if ($Publish) {
  gh auth status *> $null
  if ($LASTEXITCODE) { throw "Log in to GitHub first: gh auth login" }
}

# 1. The version, in the three places that carry it
$utf8 = New-Object System.Text.UTF8Encoding($false)
$conf = Join-Path $root 'src-tauri\tauri.conf.json'
[IO.File]::WriteAllText($conf, ((Get-Content $conf -Raw) -replace '"version": "\d+\.\d+\.\d+"', "`"version`": `"$Version`""), $utf8)
$cargo = Join-Path $root 'src-tauri\Cargo.toml'
[IO.File]::WriteAllText($cargo, ((Get-Content $cargo -Raw) -replace '(?m)^version = "\d+\.\d+\.\d+"', "version = `"$Version`""), $utf8)
$pkg = Join-Path $root 'package.json'
[IO.File]::WriteAllText($pkg, ((Get-Content $pkg -Raw) -replace '"version": "\d+\.\d+\.\d+"', "`"version`": `"$Version`""), $utf8)

# 2. A signed build (into target-dist, so a copy of Arcade running from target\release doesn't block it)
$env:TAURI_SIGNING_PRIVATE_KEY = Get-Content $key -Raw
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ""
$env:CARGO_TARGET_DIR = Join-Path $root 'src-tauri\target-dist'
npx tauri build
if ($LASTEXITCODE) { throw "The build failed" }

# 3. The files for GitHub: the installer (named without spaces, which GitHub would change) and latest.json,
#    which tells installed copies about the new version and carries the installer's signature
$bundle = Join-Path $env:CARGO_TARGET_DIR "release\bundle\nsis"
$setup = Join-Path $bundle "Arcade Library_${Version}_x64-setup.exe"
$out = Join-Path $root "release\$Version"
New-Item -ItemType Directory -Force $out | Out-Null
$name = "Arcade-Library_${Version}_x64-setup.exe"
Copy-Item $setup (Join-Path $out $name) -Force
$latest = [ordered]@{
  version   = $Version
  notes     = $Notes
  pub_date  = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
  platforms = [ordered]@{
    'windows-x86_64' = [ordered]@{
      signature = (Get-Content "$setup.sig" -Raw).Trim()
      url       = "https://github.com/$Repo/releases/download/v$Version/$name"
    }
  }
}
[IO.File]::WriteAllText((Join-Path $out 'latest.json'), ($latest | ConvertTo-Json -Depth 5), $utf8)
Write-Host "Release files are in $out"

# 4. Publish: a GitHub release tagged vX.Y.Z on the current commit, marked as the latest
if ($Publish) {
  $branch = git rev-parse --abbrev-ref HEAD
  git add src-tauri/tauri.conf.json src-tauri/Cargo.toml src-tauri/Cargo.lock package.json package-lock.json
  git diff --cached --quiet
  if ($LASTEXITCODE) { git commit -q -m "Arcade $Version" }
  git push --ipv4 origin $branch
  if ($LASTEXITCODE) { throw "Pushing $branch failed" }
  $notesText = if ($Notes) { $Notes } else { "Arcade $Version" }
  gh release create "v$Version" (Join-Path $out $name) (Join-Path $out 'latest.json') --repo $Repo --target $branch --title "Arcade $Version" --notes $notesText --latest
  if ($LASTEXITCODE) { throw "Publishing failed" }
  Write-Host "Published: https://github.com/$Repo/releases/tag/v$Version"
}
