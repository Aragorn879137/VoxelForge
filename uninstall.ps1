<#
.SYNOPSIS
    Uninstalls VoxelForge from the current Windows user profile.
.DESCRIPTION
    Closes running VoxelForge instances, removes the installation folder and shortcuts, and
    prompts before deleting saved worlds in %AppData%\VoxelForge.
#>
[CmdletBinding()]
param(
    [switch]$KeepWorlds,
    [switch]$DeleteWorlds
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Write-Step([string]$Message) {
    Write-Host "`n==> $Message" -ForegroundColor Cyan
}

function Write-Ok([string]$Message) {
    Write-Host "  [OK] $Message" -ForegroundColor Green
}

$InstallDir    = Join-Path $env:LOCALAPPDATA 'Programs\VoxelForge'
$WebViewCache  = Join-Path $env:LOCALAPPDATA 'VoxelForge'
$AppDataWorlds = Join-Path $env:APPDATA 'VoxelForge'
$DesktopLnk    = Join-Path ([Environment]::GetFolderPath('Desktop')) 'VoxelForge.lnk'
$StartMenuDir  = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\VoxelForge'

Write-Host "==============================================" -ForegroundColor White
Write-Host "       VoxelForge Windows Uninstaller         " -ForegroundColor White
Write-Host "==============================================" -ForegroundColor White

# 1. Close running VoxelForge instances
Write-Step "Checking for running VoxelForge processes..."
$running = Get-Process -Name 'VoxelForge' -ErrorAction SilentlyContinue
if ($running) {
    $running | Stop-Process -Force
    Start-Sleep -Milliseconds 600
    Write-Ok "Closed running VoxelForge process."
} else {
    Write-Ok "VoxelForge is not currently running."
}

# 2. Remove shortcuts
Write-Step "Removing Desktop and Start Menu shortcuts..."
if (Test-Path -LiteralPath $DesktopLnk) {
    Remove-Item -LiteralPath $DesktopLnk -Force
    Write-Ok "Removed Desktop shortcut."
}
if (Test-Path -LiteralPath $StartMenuDir) {
    Remove-Item -LiteralPath $StartMenuDir -Recurse -Force
    Write-Ok "Removed Start Menu folder."
}

# 3. Remove installation directory and WebView2 cache
Write-Step "Removing installation files..."
if (Test-Path -LiteralPath $InstallDir) {
    Remove-Item -LiteralPath $InstallDir -Recurse -Force
    Write-Ok "Removed $InstallDir"
} else {
    Write-Ok "Install folder already removed."
}

if (Test-Path -LiteralPath $WebViewCache) {
    Remove-Item -LiteralPath $WebViewCache -Recurse -Force
    Write-Ok "Removed WebView2 local cache ($WebViewCache)"
}

# 4. Ask before deleting saved worlds in %AppData%\VoxelForge
if (Test-Path -LiteralPath $AppDataWorlds) {
    $shouldDelete = $false
    if ($DeleteWorlds) {
        $shouldDelete = $true
    } elseif (-not $KeepWorlds) {
        Write-Host ""
        $ans = Read-Host "Do you also want to delete saved worlds and settings in '$AppDataWorlds'? (y/N)"
        if ($ans -match '^(y|yes)$') {
            $shouldDelete = $true
        }
    }

    if ($shouldDelete) {
        Remove-Item -LiteralPath $AppDataWorlds -Recurse -Force
        Write-Ok "Deleted saved worlds in $AppDataWorlds"
    } else {
        Write-Ok "Kept saved worlds in $AppDataWorlds"
    }
}

Write-Host "`nVoxelForge has been uninstalled." -ForegroundColor Green
