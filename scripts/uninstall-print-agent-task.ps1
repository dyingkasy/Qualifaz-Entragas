$ErrorActionPreference = "Stop"

param(
  [string]$TaskName = "DeliveryHubPrintAgent"
)

try { Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue | Out-Null } catch {}
try { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false | Out-Null } catch {}

Write-Host "Removed scheduled task: $TaskName"

