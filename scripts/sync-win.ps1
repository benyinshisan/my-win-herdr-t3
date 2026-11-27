[CmdletBinding()]
param(
  [ValidateSet("deploy", "capture")]
  [string]$Direction = "deploy",

  [string]$AppHome = $(if ($env:HERDR_APP_HOME) { $env:HERDR_APP_HOME } else { Join-Path $HOME ".config\herdr-app" }),

  [switch]$Check,
  [switch]$SkipShared
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

if (!(Test-Path $AppHome)) {
  throw "Herdr App home not found: $AppHome"
}

$ExcludedFiles = @("gpui-kit.d.ts", "jsconfig.json")
function Test-Excluded($Name) {
  return ($ExcludedFiles -contains $Name) -or ($Name -like "check*.cjs")
}

function Copy-ModTree {
  param([string]$SourceDir, [string]$DestDir)
  if (!(Test-Path $SourceDir)) { return }
  New-Item -ItemType Directory -Force -Path $DestDir | Out-Null

  $srcFiles = @{}
  Get-ChildItem $SourceDir -Recurse -File | ForEach-Object {
    if (Test-Excluded $_.Name) { return }
    $rel = $_.FullName.Substring($SourceDir.Length + 1)
    $srcFiles[$rel] = $_.FullName
    $target = Join-Path $DestDir $rel
    $parent = Split-Path $target -Parent
    if (!(Test-Path $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
    Copy-Item $_.FullName $target -Force
  }

  # Remove stale files in DestDir (except excluded generated/test files)
  Get-ChildItem $DestDir -Recurse -File | ForEach-Object {
    if (Test-Excluded $_.Name) { return }
    $rel = $_.FullName.Substring($DestDir.Length + 1)
    if (-not $srcFiles.ContainsKey($rel)) {
      Remove-Item $_.FullName -Force
    }
  }
}

function Sync-SharedModules {
  $syncSh = Join-Path $RepoRoot "scripts\sync.sh"
  if (!(Test-Path $syncSh)) { return }
  $count = 0
  foreach ($line in Get-Content $syncSh) {
    if ($line -match '^share\s+(\S+)\s+(.+)$') {
      $modFile = Join-Path $RepoRoot "shared\$($Matches[1]).js"
      if (!(Test-Path $modFile)) { continue }
      $dirs = $Matches[2].Trim() -split '\s+'
      foreach ($d in $dirs) {
        $targetDir = Join-Path $RepoRoot ($d -replace '/', '\')
        if (Test-Path $targetDir) {
          Copy-Item $modFile (Join-Path $targetDir "$($Matches[1]).js") -Force
          $count++
        }
      }
    }
  }
  Write-Host "Synced shared/*.js copies ($count files updated)."
}

function Merge-KeysToApp {
  $repoKeysPath = Join-Path $RepoRoot "keys.json"
  $appKeysPath = Join-Path $AppHome "keys.json"
  if (!(Test-Path $repoKeysPath)) { return }

  $repoKeys = Get-Content $repoKeysPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $appKeys = if (Test-Path $appKeysPath) {
    Get-Content $appKeysPath -Raw -Encoding UTF8 | ConvertFrom-Json
  } else {
    [pscustomobject]@{}
  }

  $merged = [ordered]@{}
  foreach ($p in $appKeys.PSObject.Properties) {
    $sec = [ordered]@{}
    foreach ($kp in $p.Value.PSObject.Properties) { $sec[$kp.Name] = $kp.Value }
    $merged[$p.Name] = $sec
  }
  foreach ($p in $repoKeys.PSObject.Properties) {
    # Sections owned by herdr-t3 (layout:herdr-t3, mod:*) are replaced cleanly so stale keys are removed.
    $sec = [ordered]@{}
    foreach ($kp in $p.Value.PSObject.Properties) { $sec[$kp.Name] = $kp.Value }
    $merged[$p.Name] = $sec
  }

  $jsonOut = $merged | ConvertTo-Json -Depth 10
  [System.IO.File]::WriteAllText($appKeysPath, $jsonOut + "`n", [System.Text.UTF8Encoding]::new($false))
}

function Capture-KeysToRepo {
  $repoKeysPath = Join-Path $RepoRoot "keys.json"
  $appKeysPath = Join-Path $AppHome "keys.json"
  if (!(Test-Path $repoKeysPath) -or !(Test-Path $appKeysPath)) { return }

  $repoKeys = Get-Content $repoKeysPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $appKeys = Get-Content $appKeysPath -Raw -Encoding UTF8 | ConvertFrom-Json

  $repoSections = [System.Collections.Generic.HashSet[string]]::new()
  foreach ($p in $repoKeys.PSObject.Properties) { [void]$repoSections.Add($p.Name) }

  $captured = [ordered]@{}
  foreach ($p in $appKeys.PSObject.Properties) {
    if ($repoSections.Contains($p.Name) -or $p.Name -eq "layout:herdr-t3" -or $p.Name -like "mod:t3-*") {
      $sec = [ordered]@{}
      foreach ($kp in $p.Value.PSObject.Properties) { $sec[$kp.Name] = $kp.Value }
      $captured[$p.Name] = $sec
    }
  }

  $oldNorm = ($repoKeys | ConvertTo-Json -Depth 10 -Compress)
  $newNorm = ($captured | ConvertTo-Json -Depth 10 -Compress)
  if ($oldNorm -ne $newNorm) {
    $jsonOut = $captured | ConvertTo-Json -Depth 10
    [System.IO.File]::WriteAllText($repoKeysPath, $jsonOut + "`n", [System.Text.UTF8Encoding]::new($false))
    Write-Host "Updated repo keys.json from AppHome."
  }
}

function Invoke-ModChecks {
  $mods = Get-ChildItem (Join-Path $RepoRoot "mods") -Directory -Filter "t3-*"
  $failed = @()
  $prevPref = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    foreach ($m in $mods) {
      $modPath = Join-Path $AppHome "mods\$($m.Name)"
      $out = & herdr-app check $modPath 2>&1 | Out-String
      if ($LASTEXITCODE -ne 0) {
        $failed += $m.Name
        Write-Host "FAIL $($m.Name):" -ForegroundColor Red
        Write-Host $out
      } else {
        Write-Host "OK   $($m.Name)" -ForegroundColor Green
      }
    }
  } finally {
    $ErrorActionPreference = $prevPref
  }
  if ($failed.Count -gt 0) {
    throw "herdr-app check failed for: $($failed -join ', ')"
  }
}

if ($Direction -eq "deploy") {
  Write-Host "=== Deploying D:\herdr-t3 -> $AppHome ===" -ForegroundColor Cyan
  if (-not $SkipShared) { Sync-SharedModules }

  New-Item -ItemType Directory -Force -Path (Join-Path $AppHome "layouts"), (Join-Path $AppHome "mods"), (Join-Path $AppHome "themes") | Out-Null
  Copy-Item (Join-Path $RepoRoot "layouts\herdr-t3.json") (Join-Path $AppHome "layouts\herdr-t3.json") -Force
  Copy-Item (Join-Path $RepoRoot "layouts\herdr-t3.svg") (Join-Path $AppHome "layouts\herdr-t3.svg") -Force

  Get-ChildItem (Join-Path $RepoRoot "mods") -Directory -Filter "t3-*" | ForEach-Object {
    Copy-ModTree -SourceDir $_.FullName -DestDir (Join-Path $AppHome "mods\$($_.Name)")
  }

  $themesSrc = Join-Path $RepoRoot "extras\themes"
  if (Test-Path $themesSrc) {
    Get-ChildItem $themesSrc -Filter "*.json" | ForEach-Object {
      $destTheme = Join-Path $AppHome "themes\$($_.Name)"
      if (Test-Path $destTheme) {
        Copy-Item $_.FullName $destTheme -Force
      }
    }
  }

  Merge-KeysToApp
  Write-Host "Deploy complete." -ForegroundColor Green

  if ($Check) {
    Write-Host "=== Running herdr-app check ===" -ForegroundColor Cyan
    Invoke-ModChecks
  }
}
elseif ($Direction -eq "capture") {
  Write-Host "=== Capturing $AppHome -> $RepoRoot ===" -ForegroundColor Cyan
  Copy-Item (Join-Path $AppHome "layouts\herdr-t3.json") (Join-Path $RepoRoot "layouts\herdr-t3.json") -Force
  if (Test-Path (Join-Path $AppHome "layouts\herdr-t3.svg")) {
    Copy-Item (Join-Path $AppHome "layouts\herdr-t3.svg") (Join-Path $RepoRoot "layouts\herdr-t3.svg") -Force
  }

  Get-ChildItem (Join-Path $RepoRoot "mods") -Directory -Filter "t3-*" | ForEach-Object {
    $appMod = Join-Path $AppHome "mods\$($_.Name)"
    if (Test-Path $appMod) {
      Copy-ModTree -SourceDir $appMod -DestDir $_.FullName
    }
  }

  $themesSrc = Join-Path $RepoRoot "extras\themes"
  if (Test-Path $themesSrc) {
    Get-ChildItem $themesSrc -Filter "*.json" | ForEach-Object {
      $appTheme = Join-Path $AppHome "themes\$($_.Name)"
      if (Test-Path $appTheme) {
        Copy-Item $appTheme $_.FullName -Force
      }
    }
  }

  Capture-KeysToRepo

  # Warn if any shared/*.js copy inside mods/t3-* diverged from shared/
  $sharedDir = Join-Path $RepoRoot "shared"
  if (Test-Path $sharedDir) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
      $diverged = @()
      Get-ChildItem $sharedDir -Filter "*.js" | ForEach-Object {
        $sHash = [BitConverter]::ToString($sha.ComputeHash([System.IO.File]::ReadAllBytes($_.FullName)))
        $sName = $_.Name
        Get-ChildItem (Join-Path $RepoRoot "mods") -Directory -Filter "t3-*" | ForEach-Object {
          $copy = Join-Path $_.FullName $sName
          if (Test-Path $copy) {
            $cHash = [BitConverter]::ToString($sha.ComputeHash([System.IO.File]::ReadAllBytes($copy)))
            if ($cHash -ne $sHash) {
              $diverged += "$($_.Name)/$sName"
            }
          }
        }
      }
      if ($diverged.Count -gt 0) {
        Write-Warning "The following mod copies differ from shared/*.js (update shared/ if intended for all mods): $($diverged -join ', ')"
      }
    } finally {
      $sha.Dispose()
    }
  }

  Write-Host "=== git status ===" -ForegroundColor Cyan
  git -C $RepoRoot status --short
}
