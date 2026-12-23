<#
.SYNOPSIS
    Installs VoxelForge natively on Windows 10/11 without Administrator privileges.
.DESCRIPTION
    Verifies Node.js/npm, .NET 8 SDK, and Microsoft Edge WebView2 Runtime; builds /game and
    publishes /launcher for win-x64; installs to %LOCALAPPDATA%\Programs\VoxelForge; and creates
    Desktop and Start Menu shortcuts.
#>
[CmdletBinding()]
param(
    [switch]$NoLaunch,
    [switch]$LaunchNow
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Write-Step([string]$Message) {
    Write-Host "`n==> $Message" -ForegroundColor Cyan
}

function Write-Ok([string]$Message) {
    Write-Host "  [OK] $Message" -ForegroundColor Green
}

function Write-Warn([string]$Message) {
    Write-Host "  [WARN] $Message" -ForegroundColor Yellow
}

function Test-WebView2Runtime {
    $regPaths = @(
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
        'HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
        'HKCU:\Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
    )
    foreach ($path in $regPaths) {
        if (Test-Path -LiteralPath $path) {
            $pv = (Get-ItemProperty -LiteralPath $path -ErrorAction SilentlyContinue).pv
            if (-not [string]::IsNullOrWhiteSpace($pv) -and $pv -ne '0.0.0.0') {
                return $pv
            }
        }
    }
    return $null
}

$RepoRoot   = $PSScriptRoot
$GameDir    = Join-Path $RepoRoot 'game'
$LauncherDir = Join-Path $RepoRoot 'launcher'
$InstallDir = Join-Path $env:LOCALAPPDATA 'Programs\VoxelForge'
$ExePath    = Join-Path $InstallDir 'VoxelForge.exe'

Write-Host "==============================================" -ForegroundColor White
Write-Host "        VoxelForge Windows Installer          " -ForegroundColor White
Write-Host "==============================================" -ForegroundColor White

# 1. Prerequisite Checks
Write-Step "Checking prerequisites (no Administrator rights required)..."

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
$npmCmd  = Get-Command npm  -ErrorAction SilentlyContinue
if (-not $nodeCmd -or -not $npmCmd) {
    throw "Node.js and npm are required. Please install Node.js 18+ from https://nodejs.org/ and re-run install.ps1."
}
$nodeVer = (& node -v).Trim()
$npmVer  = (& npm -v).Trim()
Write-Ok "Node.js $nodeVer / npm $npmVer"

$dotnetCmd = Get-Command dotnet -ErrorAction SilentlyContinue
if (-not $dotnetCmd) {
    throw ".NET 8 SDK is required. Please install .NET 8 SDK from https://dotnet.microsoft.com/download/dotnet/8.0 and re-run install.ps1."
}
$sdkList = & dotnet --list-sdks
$hasNet8 = $sdkList | Where-Object { $_ -match '^8\.' }
if (-not $hasNet8) {
    throw ".NET 8 SDK was not found in 'dotnet --list-sdks'. Please install the .NET 8 SDK and re-run install.ps1."
}
Write-Ok ".NET 8 SDK detected ($($hasNet8 | Select-Object -First 1))"

$wv2Version = Test-WebView2Runtime
if (-not $wv2Version) {
    Write-Warn "Microsoft Edge WebView2 Runtime was not detected in the registry."
    Write-Warn "Install it from: https://developer.microsoft.com/microsoft-edge/webview2/ (Evergreen Bootstrapper)"
    $cont = Read-Host "Continue installation anyway? (y/N)"
    if ($cont -notmatch '^(y|yes)$') {
        exit 1
    }
} else {
    Write-Ok "Microsoft Edge WebView2 Runtime $wv2Version"
}

# 2. Build Game Engine (/game)
Write-Step "Building VoxelForge game engine (/game)..."
Push-Location $GameDir
try {
    if (Test-Path -LiteralPath (Join-Path $GameDir 'package-lock.json')) {
        & npm ci
    } else {
        & npm install
    }
    if ($LASTEXITCODE -ne 0) { throw "npm install failed with exit code $LASTEXITCODE" }

    & npm run build
    if ($LASTEXITCODE -ne 0) { throw "npm run build failed with exit code $LASTEXITCODE" }
}
finally {
    Pop-Location
}
Write-Ok "Game bundle built cleanly to game\dist"

# 3. Stop any running VoxelForge instance
Write-Step "Closing any running VoxelForge.exe instances..."
$running = Get-Process -Name 'VoxelForge' -ErrorAction SilentlyContinue
if ($running) {
    $running | Stop-Process -Force
    Start-Sleep -Milliseconds 600
    Write-Ok "Closed existing VoxelForge process."
} else {
    Write-Ok "No running VoxelForge process found."
}

# 4. Publish Native Launcher (/launcher) directly into user-local install directory
Write-Step "Publishing native Windows launcher to $InstallDir..."
if (-not (Test-Path -LiteralPath $InstallDir)) {
    New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
}

Push-Location $LauncherDir
try {
    & dotnet publish 'VoxelForge.csproj' -c Release -r win-x64 --self-contained false -o $InstallDir
    if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed with exit code $LASTEXITCODE" }
}
finally {
    Pop-Location
}

# Ensure offline game bundle is synced into $InstallDir\www
$wwwTarget = Join-Path $InstallDir 'www'
if (Test-Path -LiteralPath $wwwTarget) {
    Remove-Item -LiteralPath $wwwTarget -Recurse -Force
}
Copy-Item -Path (Join-Path $GameDir 'dist') -Destination $wwwTarget -Recurse -Force
Write-Ok "Published VoxelForge.exe and offline assets to $InstallDir"

# 5. Create Desktop & Start Menu shortcuts via WScript.Shell
Write-Step "Creating Desktop and Start Menu shortcuts..."
$wsh = New-Object -ComObject WScript.Shell

$desktopDir = [Environment]::GetFolderPath('Desktop')
$desktopLnk = Join-Path $desktopDir 'VoxelForge.lnk'
$sc1 = $wsh.CreateShortcut($desktopLnk)
$sc1.TargetPath = $ExePath
$sc1.WorkingDirectory = $InstallDir
$sc1.Description = 'VoxelForge - Standalone 3D Voxel Sandbox'
$sc1.IconLocation = "$ExePath,0"
$sc1.Save()
Write-Ok "Created Desktop shortcut: $desktopLnk"

$startMenuDir = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\VoxelForge'
if (-not (Test-Path -LiteralPath $startMenuDir)) {
    New-Item -ItemType Directory -Path $startMenuDir -Force | Out-Null
}
$startMenuLnk = Join-Path $startMenuDir 'VoxelForge.lnk'
$sc2 = $wsh.CreateShortcut($startMenuLnk)
$sc2.TargetPath = $ExePath
$sc2.WorkingDirectory = $InstallDir
$sc2.Description = 'VoxelForge - Standalone 3D Voxel Sandbox'
$sc2.IconLocation = "$ExePath,0"
$sc2.Save()
Write-Ok "Created Start Menu shortcut: $startMenuLnk"

Write-Host "`nVoxelForge installation complete!" -ForegroundColor Green
Write-Host "Saved worlds are stored in: $env:APPDATA\VoxelForge\worlds" -ForegroundColor Gray

# 6. Offer to launch immediately
if ($LaunchNow) {
    Start-Process -FilePath $ExePath -WorkingDirectory $InstallDir
} elseif (-not $NoLaunch) {
    $ans = Read-Host "`nLaunch VoxelForge now? (Y/n)"
    if ([string]::IsNullOrWhiteSpace($ans) -or $ans -match '^(y|yes)$') {
        Start-Process -FilePath $ExePath -WorkingDirectory $InstallDir
    }
}
