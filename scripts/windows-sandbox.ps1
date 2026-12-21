# DevDeck — launch Windows Sandbox with a DevDeck config (optional, v1.0).
#
# What this does:
#   1. Checks Windows Sandbox is available (Windows 10/11 Pro/Enterprise).
#   2. Writes a .wsb config (DevDeck-Sandbox.wsb) that maps your allowed
#      folders READ-ONLY into the Sandbox, with networking and vGPU off.
#   3. Launches Windows Sandbox with that config.
#
# What it does NOT do:
#   - It does not install DevDeck inside the Sandbox for you, and it
#     does not make DevDeck run commands inside the Sandbox automatically.
#     In DevDeck, set Sandbox mode to "Windows Sandbox" and DevDeck will
#     refuse to run a command on the host in that mode until you have
#     launched the Sandbox this way. That refusal is deliberate: running
#     a command on the host while claiming it was sandboxed would be
#     worse than refusing. See docs/SECURITY.md §1/§10.
#
# Usage (PowerShell, as Administrator is NOT required for Sandbox itself,
# but the feature must be enabled in Windows Features):
#   .\scripts\windows-sandbox.ps1
#   .\scripts\windows-sandbox.ps1 -AllowedFolders "C:\Users\Polash\Desktop","C:\Users\Polash\Documents"
#
# To enable Windows Sandbox if it is missing:
#   Enable-WindowsOptionalFeature -Online -FeatureName Containers-DisposableClientVM -All
#   (then restart Windows)

param(
    [string[]]$AllowedFolders = @(),
    [string]$WsbPath = "$env:LOCALAPPDATA\DevDeck\DevDeck-Sandbox.wsb"
)

$ErrorActionPreference = 'Stop'

if ($env:OS -ne 'Windows_NT') {
    Write-Error 'Windows Sandbox only runs on Windows 10/11 Pro or Enterprise.'
    exit 1
}

$sandboxExe = Join-Path $env:SystemRoot 'System32\WindowsSandbox.exe'
if (-not (Test-Path $sandboxExe)) {
    Write-Error 'Windows Sandbox was not found. Enable it in Windows Features: Containers-DisposableClientVM, then restart Windows.'
    exit 1
}

if (-not $AllowedFolders -or $AllowedFolders.Count -eq 0) {
    $AllowedFolders = @(
        (Join-Path $env:USERPROFILE 'Desktop'),
        (Join-Path $env:USERPROFILE 'Documents')
    )
}

function Escape-Xml([string]$s) {
    return $s.Replace('&', '&amp;').Replace('<', '&lt;').Replace('>', '&gt;').Replace('"', '&quot;')
}

$mapped = ''
foreach ($folder in $AllowedFolders) {
    $esc = Escape-Xml $folder
    $mapped += "  <MappedFolder>`n    <HostFolder>$esc</HostFolder>`n    <ReadOnly>true</ReadOnly>`n  </MappedFolder>`n"
}

$wsb = @"
<Configuration>
  <VGpu>Disable</VGpu>
  <Networking>Disable</Networking>
  <MappedFolders>
$mapped  </MappedFolders>
</Configuration>
"@

$dir = Split-Path $WsbPath -Parent
if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
$wsb | Out-File -FilePath $WsbPath -Encoding utf8
Write-Host "Wrote Sandbox config: $WsbPath"
Write-Host 'Mapped folders (read-only):'
$AllowedFolders | ForEach-Object { Write-Host "  - $_" }
Write-Host 'Launching Windows Sandbox…'
Start-Process -FilePath $sandboxExe -ArgumentList "`"$WsbPath`""
Write-Host 'Windows Sandbox launched. DevDeck in "Windows Sandbox" mode will still refuse host commands — run untrusted work inside the Sandbox window.'
