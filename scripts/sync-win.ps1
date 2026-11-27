[CmdletBinding()]
param(
  [ValidateSet("deploy", "capture")]
  [string]$Direction = "deploy",

  [string]$AppHome = $(if ($env:HERDR_APP_HOME) { $env:HERDR_APP_HOME } else { Join-Path $HOME ".config\herdr-app" }),

  [switch]$Check,
  [switch]$SkipShared,
  [switch]$IncludeExtras
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

if (!(Test-Path $AppHome)) {
  throw "Herdr App home not found: $AppHome"
}

$ExcludedFiles = @("gpui-kit.d.ts", "jsconfig.json")
function Test-Excluded($Name, [string[]]$ExtraExclude = @()) {
  return ($ExcludedFiles -contains $Name) -or ($ExtraExclude -contains $Name) -or ($Name -like "check*.cjs")
}

function Copy-ModTree {
  param(
    [string]$SourceDir,
    [string]$DestDir,
    [string[]]$ExcludeNames = @()
  )
  if (!(Test-Path $SourceDir)) { return }
  New-Item -ItemType Directory -Force -Path $DestDir | Out-Null

  $srcFiles = @{}
  Get-ChildItem $SourceDir -Recurse -File | ForEach-Object {
    if (Test-Excluded $_.Name $ExcludeNames) { return }
    $rel = $_.FullName.Substring($SourceDir.Length + 1)
    $srcFiles[$rel] = $_.FullName
    $target = Join-Path $DestDir $rel
    $parent = Split-Path $target -Parent
    if (!(Test-Path $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
    Copy-Item $_.FullName $target -Force
  }

  # Remove stale files in DestDir (except excluded generated/test/user-owned files)
  Get-ChildItem $DestDir -Recurse -File | ForEach-Object {
    if (Test-Excluded $_.Name $ExcludeNames) { return }
    $rel = $_.FullName.Substring($DestDir.Length + 1)
    if (-not $srcFiles.ContainsKey($rel)) {
      Remove-Item $_.FullName -Force
    }
  }
}

function Mirror-IconDir {
  param([string]$SourceDir, [string]$DestDir)
  if (!(Test-Path $SourceDir)) { throw "Missing icon source directory: $SourceDir" }
  Copy-ModTree -SourceDir $SourceDir -DestDir $DestDir
}

function Copy-IconFile {
  param([string]$SourceFile, [string]$DestDir, [string]$DestName = $null)
  if (!(Test-Path $SourceFile)) { throw "Missing icon source file: $SourceFile" }
  New-Item -ItemType Directory -Force -Path $DestDir | Out-Null
  $name = if ($DestName) { $DestName } else { Split-Path $SourceFile -Leaf }
  Copy-Item $SourceFile (Join-Path $DestDir $name) -Force
}

function Sync-SharedModules {
  $syncSh = Join-Path $RepoRoot "scripts\sync.sh"
  if (!(Test-Path $syncSh)) { throw "Missing scripts/sync.sh: $syncSh" }
  $jsCount = 0
  foreach ($line in Get-Content $syncSh) {
    if ($line -match '^share\s+(\S+)\s+(.+)$') {
      $modFile = Join-Path $RepoRoot "shared\$($Matches[1]).js"
      if (!(Test-Path $modFile)) { throw "Missing shared module: $modFile" }
      $dirs = $Matches[2].Trim() -split '\s+'
      foreach ($d in $dirs) {
        $targetDir = Join-Path $RepoRoot ($d -replace '/', '\')
        if (!(Test-Path $targetDir)) {
          throw "Missing shared target directory: $targetDir (from sync.sh: $line)"
        }
        Copy-Item $modFile (Join-Path $targetDir "$($Matches[1]).js") -Force
        $jsCount++
      }
    }
  }

  # Mirror shared icon directories and shared UI/app icons (parity with scripts/sync.sh:64-76).
  foreach ($d in @("mods\t3-files", "mods\t3-chrome", "extras\mods\review")) {
    Mirror-IconDir (Join-Path $RepoRoot "shared\icons\pierre") (Join-Path $RepoRoot "$d\icons\pierre")
  }
  foreach ($d in @("mods\t3-files", "extras\mods\review")) {
    Mirror-IconDir (Join-Path $RepoRoot "shared\icons\tree") (Join-Path $RepoRoot "$d\icons\tree")
  }
  $iconCount = 0
  $uiIcons = @(
    @{ file = "chevron-right.svg"; dirs = @("mods\t3-menu", "mods\t3-files", "mods\t3-actions", "extras\mods\review") },
    @{ file = "folder.svg"; dirs = @("mods\t3-inbox", "mods\t3-agents", "mods\t3-picker", "mods\t3-spaces", "mods\t3-new-menu", "mods\t3-tabs", "mods\t3-menu") },
    @{ file = "circle-dashed.svg"; dirs = @("mods\t3-pane", "mods\t3-agents", "mods\t3-tabs", "mods\t3-picker", "mods\t3-chrome", "mods\t3-inbox", "mods\t3-menu", "extras\mods\pulls-review", "extras\mods\review") },
    @{ file = "loader-circle.svg"; dirs = @("mods\t3-files", "extras\mods\review", "extras\mods\asciicn-wallpaper") }
  )
  foreach ($item in $uiIcons) {
    $srcFile = Join-Path $RepoRoot "shared\icons\ui\$($item.file)"
    foreach ($d in $item.dirs) {
      Copy-IconFile $srcFile (Join-Path $RepoRoot "$d\icons")
      $iconCount++
    }
  }
  foreach ($icon in @("finder", "vscode", "vscodium", "cursor", "zed", "app-window")) {
    Copy-IconFile (Join-Path $RepoRoot "mods\t3-actions\icons\$icon.svg") (Join-Path $RepoRoot "mods\t3-files\icons")
    $iconCount++
  }
  foreach ($icon in @("finder", "vscode", "vscodium", "cursor", "zed", "app-window", "external-link", "folder-open", "copy", "at-sign", "check", "arrow-left", "refresh-cw")) {
    Copy-IconFile (Join-Path $RepoRoot "mods\t3-files\icons\$icon.svg") (Join-Path $RepoRoot "extras\mods\review\icons")
    $iconCount++
  }
  Write-Host "Synced shared/*.js ($jsCount files) and shared icons ($iconCount files + pierre/tree trees)."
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

  # Per-key merge (parity with scripts/update.sh:72-84): repo keys win on conflict, user's extra bindings stay.
  $notes = @()
  foreach ($p in $repoKeys.PSObject.Properties) {
    $secName = $p.Name
    $sec = if ($merged.Contains($secName)) { $merged[$secName] } else { [ordered]@{} }
    $repoNames = [System.Collections.Generic.HashSet[string]]::new()
    foreach ($kp in $p.Value.PSObject.Properties) {
      [void]$repoNames.Add($kp.Name)
      if ($sec.Contains($kp.Name) -and $sec[$kp.Name] -ne $kp.Value) {
        $notes += "replaced: $($kp.Name) = $($sec[$kp.Name]), now $($kp.Value) in $secName"
      }
      $sec[$kp.Name] = $kp.Value
    }
    foreach ($existingKey in @($sec.Keys)) {
      if (-not $repoNames.Contains($existingKey)) {
        $notes += "kept, not in the repo: $existingKey = $($sec[$existingKey]) in $secName"
      }
    }
    $merged[$secName] = $sec
  }

  $jsonOut = $merged | ConvertTo-Json -Depth 10
  [System.IO.File]::WriteAllText($appKeysPath, $jsonOut + "`n", [System.Text.UTF8Encoding]::new($false))
  foreach ($n in $notes) { Write-Host "  $n" -ForegroundColor DarkGray }
}

function Capture-KeysToRepo {
  $repoKeysPath = Join-Path $RepoRoot "keys.json"
  $appKeysPath = Join-Path $AppHome "keys.json"
  if (!(Test-Path $repoKeysPath) -or !(Test-Path $appKeysPath)) { return }

  $repoKeys = Get-Content $repoKeysPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $appKeys = Get-Content $appKeysPath -Raw -Encoding UTF8 | ConvertFrom-Json

  # Start from existing repo sections so repo-only sections (e.g. mod:help) are preserved.
  $captured = [ordered]@{}
  foreach ($p in $repoKeys.PSObject.Properties) {
    $sec = [ordered]@{}
    foreach ($kp in $p.Value.PSObject.Properties) { $sec[$kp.Name] = $kp.Value }
    $captured[$p.Name] = $sec
  }
  foreach ($p in $appKeys.PSObject.Properties) {
    if ($captured.Contains($p.Name) -or $p.Name -eq "layout:herdr-t3" -or $p.Name -like "mod:t3-*") {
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
  $modDirs = @(Get-ChildItem (Join-Path $RepoRoot "mods") -Directory -Filter "t3-*" | ForEach-Object { $_.Name })
  foreach ($extra in @("pulls-review", "review", "t3-theme-export", "asciicn-wallpaper")) {
    if (Test-Path (Join-Path $AppHome "mods\$extra")) { $modDirs += $extra }
  }
  $failed = @()
  $prevPref = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    foreach ($m in $modDirs) {
      $modPath = Join-Path $AppHome "mods\$m"
      $out = & herdr-app check $modPath 2>&1 | Out-String
      if ($LASTEXITCODE -ne 0) {
        $failed += $m
        Write-Host "FAIL ${m}:" -ForegroundColor Red
        Write-Host $out
      } else {
        Write-Host "OK   $m" -ForegroundColor Green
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
  Write-Host "=== Deploying $RepoRoot -> $AppHome ===" -ForegroundColor Cyan
  if (-not $SkipShared) { Sync-SharedModules }

  New-Item -ItemType Directory -Force -Path (Join-Path $AppHome "layouts"), (Join-Path $AppHome "mods"), (Join-Path $AppHome "themes") | Out-Null
  Copy-Item (Join-Path $RepoRoot "layouts\herdr-t3.json") (Join-Path $AppHome "layouts\herdr-t3.json") -Force
  Copy-Item (Join-Path $RepoRoot "layouts\herdr-t3.svg") (Join-Path $AppHome "layouts\herdr-t3.svg") -Force

  Get-ChildItem (Join-Path $RepoRoot "mods") -Directory -Filter "t3-*" | ForEach-Object {
    Copy-ModTree -SourceDir $_.FullName -DestDir (Join-Path $AppHome "mods\$($_.Name)")
  }

  # Sync extras/mods/* (parity with scripts/update.sh:171-176): update installed extras, or install all with -IncludeExtras.
  $extrasRoot = Join-Path $RepoRoot "extras\mods"
  if (Test-Path $extrasRoot) {
    $reviewInstalled = $IncludeExtras -or (Test-Path (Join-Path $AppHome "mods\pulls-review")) -or (Test-Path (Join-Path $AppHome "mods\review"))
    if ($reviewInstalled) {
      foreach ($m in @("pulls-review", "review")) {
        $srcExtra = Join-Path $extrasRoot $m
        if (Test-Path $srcExtra) {
          Copy-ModTree -SourceDir $srcExtra -DestDir (Join-Path $AppHome "mods\$m") -ExcludeNames @("config.json")
        }
      }
    }
    foreach ($m in @("t3-theme-export", "asciicn-wallpaper")) {
      $srcExtra = Join-Path $extrasRoot $m
      $destExtra = Join-Path $AppHome "mods\$m"
      if ((Test-Path $srcExtra) -and ($IncludeExtras -or (Test-Path $destExtra))) {
        Copy-ModTree -SourceDir $srcExtra -DestDir $destExtra
      }
    }
  }

  $themesSrc = Join-Path $RepoRoot "extras\themes"
  if (Test-Path $themesSrc) {
    Get-ChildItem $themesSrc -Filter "*.json" | ForEach-Object {
      $destTheme = Join-Path $AppHome "themes\$($_.Name)"
      if ($IncludeExtras -or (Test-Path $destTheme)) {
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
