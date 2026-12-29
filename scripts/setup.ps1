# Checks the tools Aura needs and installs what is missing.
# Run from any folder:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup.ps1

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$minNode = [version]'18.0.0'
$minRust = [version]'1.90.0'
$minWindowsBuild = 17763
$webView2Keys = @(
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
    'HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
    'HKCU:\Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
)

function Refresh-Path {
    $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $user = [Environment]::GetEnvironmentVariable('Path', 'User')
    $env:Path = "$machine;$user"
}

function Find-Tool([string]$name) {
    return Get-Command $name -ErrorAction SilentlyContinue
}

function Get-ToolVersion([string]$text) {
    if ($text -match '(\d+)\.(\d+)\.(\d+)') {
        return [version]"$($Matches[1]).$($Matches[2]).$($Matches[3])"
    }
    return $null
}

function Test-Winget {
    return [bool](Find-Tool 'winget')
}

function Install-WithWinget([string]$id) {
    if (-not (Test-Winget)) {
        Write-Warning "winget is not available. Install $id manually."
        return $false
    }
    Write-Host "Installing $id with winget..."
    & winget install --id $id --exact --accept-package-agreements --accept-source-agreements --silent
    return ($LASTEXITCODE -eq 0)
}

function Update-WithWinget([string]$id) {
    if (-not (Test-Winget)) {
        return $false
    }
    Write-Host "Updating $id with winget..."
    & winget upgrade --id $id --exact --accept-package-agreements --accept-source-agreements --silent
    return ($LASTEXITCODE -eq 0)
}

function Get-WebView2Version {
    foreach ($key in $webView2Keys) {
        if (Test-Path $key) {
            $pv = (Get-ItemProperty -Path $key -Name 'pv' -ErrorAction SilentlyContinue).pv
            if ($pv -and $pv -ne '0.0.0.0') {
                return $pv
            }
        }
    }
    return $null
}

function Install-WebView2 {
    if (Test-Winget) {
        Write-Host 'Installing Microsoft Edge WebView2 Runtime with winget...'
        & winget install --id 'Microsoft.EdgeWebView2Runtime' --exact --accept-package-agreements --accept-source-agreements --silent
        if (Get-WebView2Version) {
            return $true
        }
    }
    Write-Host 'Downloading the WebView2 bootstrapper...'
    $setup = Join-Path $env:TEMP 'MicrosoftEdgeWebview2Setup.exe'
    try {
        Invoke-WebRequest -Uri 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $setup -UseBasicParsing
        Start-Process -FilePath $setup -ArgumentList '/silent', '/install' -Wait -NoNewWindow
        Remove-Item $setup -Force -ErrorAction SilentlyContinue
    } catch {
        Write-Warning "WebView2 install failed: $($_.Exception.Message)"
    }
    return [bool](Get-WebView2Version)
}

# --- Node.js ---
if (-not (Find-Tool 'node')) {
    Write-Warning 'Node.js was not found. It is required.'
    if (Install-WithWinget 'OpenJS.NodeJS.LTS') {
        Refresh-Path
    }
}
if (-not (Find-Tool 'node')) {
    Write-Warning 'Node.js is still not available. Install Node.js from https://nodejs.org, then run this script again.'
    exit 1
}

$nodeVersion = Get-ToolVersion (& node --version | Out-String)
if ($nodeVersion -lt $minNode) {
    Write-Warning "Node.js $nodeVersion is too old. Aura needs Node.js 18 or newer."
    if (Update-WithWinget 'OpenJS.NodeJS.LTS') {
        Refresh-Path
        $nodeVersion = Get-ToolVersion (& node --version | Out-String)
    }
    if ($nodeVersion -lt $minNode) {
        Write-Warning "Node.js $nodeVersion is still too old. Install Node.js 18 LTS or newer from https://nodejs.org."
    }
}

# --- Rust ---
if (-not (Find-Tool 'cargo') -or -not (Find-Tool 'rustc')) {
    Write-Warning 'Rust was not found. It is required.'
    if (Install-WithWinget 'Rustlang.Rustup') {
        Refresh-Path
    }
    if (-not (Find-Tool 'cargo') -or -not (Find-Tool 'rustc')) {
        Write-Warning 'Rust is still not available. Open a new terminal, then run this script again.'
        Write-Warning 'Manual install: https://rustup.rs'
    }
}

if (Find-Tool 'rustc') {
    $rustVersion = Get-ToolVersion (& rustc --version | Out-String)
    if ($rustVersion -lt $minRust) {
        Write-Warning "Rust $rustVersion is too old. Aura needs Rust 1.90 or newer."
        if (Find-Tool 'rustup') {
            Write-Host 'Updating Rust stable with rustup...'
            & rustup update stable
            Refresh-Path
            $rustVersion = Get-ToolVersion (& rustc --version | Out-String)
        }
        if ($rustVersion -lt $minRust) {
            Write-Warning "Rust $rustVersion is still too old. Update Rust with: rustup update stable"
        }
    }
}

# --- Windows runtime ---
$windowsBuild = [int](Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' -Name 'CurrentBuildNumber').CurrentBuildNumber
if ($windowsBuild -lt $minWindowsBuild) {
    Write-Warning "Windows build $windowsBuild is too old. Aura needs Windows 10 version 1809 (build 17763) or newer."
}

if (-not (Get-WebView2Version)) {
    Write-Warning 'Microsoft Edge WebView2 Runtime was not found. Aura needs it to show its windows.'
    if (-not (Install-WebView2)) {
        Write-Warning 'WebView2 is still not available. Install it from https://developer.microsoft.com/microsoft-edge/webview2/'
    }
}

# --- Packages and crates ---
Refresh-Path
& node scripts/check-deps.mjs --install
exit $LASTEXITCODE
