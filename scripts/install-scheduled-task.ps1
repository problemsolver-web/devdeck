# DevDeck — install a Windows Scheduled Task so routines can run
# even when the DevDeck window is closed (v1.0).
#
# Honest scope: DevDeck's in-app scheduler only runs while DevDeck is
# open. This script closes most of that gap locally by asking Windows
# Task Scheduler to launch DevDeck on a schedule. It does NOT make
# DevDeck a cloud always-on agent (Dots / Grok Bot do that with a cloud
# computer and a subscription). It launches the app on this PC, on
# your schedule, and the app then runs any routines that are due.
#
# What it does:
#   - Creates a Scheduled Task named "DevDeck" that launches
#     DevDeck.exe with --run-scheduled, at the interval you choose.
#   - DevDeck, when launched with --run-scheduled, runs due routines,
#     logs the run, and exits (it does not leave a window open).
#
# Usage (PowerShell — run as the user who will run DevDeck):
#   .\scripts\install-scheduled-task.ps1
#   .\scripts\install-scheduled-task.ps1 -EveryMinutes 60
#   .\scripts\install-scheduled-task.ps1 -DailyAt "08:00"
#   .\scripts\install-scheduled-task.ps1 -Uninstall
#
# To check it worked: Task Scheduler > Task Scheduler Library > DevDeck.
# To remove it: re-run with -Uninstall, or delete the task there.

param(
    [int]$EveryMinutes = 60,
    [string]$DailyAt = '',
    [string]$ExePath = '',
    [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$TaskName = 'DevDeck'

if ($Uninstall) {
    $existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if ($existing) {
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
        Write-Host "Removed scheduled task '$TaskName'."
    } else {
        Write-Host "No scheduled task named '$TaskName' was found."
    }
    exit 0
}

if (-not $ExePath) {
    $candidates = @(
        (Join-Path $env:LOCALAPPDATA 'Programs\DevDeck\DevDeck.exe'),
        (Join-Path $PSScriptRoot '..\dist\win-unpacked\DevDeck.exe'),
        (Join-Path $env:USERPROFILE 'DevDeck\dist\win-unpacked\DevDeck.exe')
    )
    foreach ($c in $candidates) {
        if (Test-Path $c) { $ExePath = (Resolve-Path $c).Path; break }
    }
}
if (-not $ExePath -or -not (Test-Path $ExePath)) {
    Write-Error "Could not find DevDeck.exe. Build it first (npm run dist) or pass -ExePath 'C:\path\to\DevDeck.exe'."
    exit 1
}

if ($DailyAt -and $DailyAt -match '^\d{1,2}:\d{2}$') {
    $trigger = New-ScheduledTaskTrigger -Daily -At $DailyAt
    $when = "daily at $DailyAt"
} else {
    if ($EveryMinutes -lt 5) { Write-Error 'EveryMinutes must be at least 5.'; exit 1 }
    $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes $EveryMinutes) -RepetitionDuration ([TimeSpan]::MaxValue)
    $when = "every $EveryMinutes minute(s)"
}

$action = New-ScheduledTaskAction -Execute $ExePath -Argument '--run-scheduled'
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited

$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($existing) { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false }

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description 'DevDeck: launch DevDeck on a schedule so due routines can run even when the window is closed. DevDeck exits after the run.' | Out-Null
Write-Host "Installed scheduled task '$TaskName' ($when) -> $ExePath --run-scheduled"
Write-Host 'Check it in Task Scheduler > Task Scheduler Library > DevDeck.'
Write-Host 'Remove it with: .\scripts\install-scheduled-task.ps1 -Uninstall'
