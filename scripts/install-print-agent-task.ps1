param(
  [string]$TaskName = "DeliveryHubPrintAgent",
  [string]$ApiUrl   = "http://localhost:4000",
  [string]$ApiToken = "",
  [string]$LogPath  = "D:\deliveryhub-ai\print-agent.log",
  [int]$AgentPort   = 43110,
  [int]$PollMs      = 2000
)

$ErrorActionPreference = "Stop"


$root = Resolve-Path (Join-Path $PSScriptRoot "..")
$startScript = Join-Path $root "scripts\start-print-agent.ps1"
if (-not (Test-Path $startScript)) { throw "Missing: $startScript" }

if ([string]::IsNullOrWhiteSpace($LogPath)) {
  $LogPath = Join-Path $root "print-agent.log"
}

if ([string]::IsNullOrWhiteSpace($ApiToken)) {
  throw "ApiToken vazio. Rode assim: .\install-print-agent-task.ps1 -ApiToken '<SEU_TOKEN_EXTERNO_PRINT_AGENT>'"
}

# Monta argumento para rodar o start script e capturar log
# Também seta ENV VARS em dois padrões para compatibilidade:
# - Novo padrão: DH_API_URL / DH_API_TOKEN / DH_AGENT_PORT / DH_POLL_MS
# - Compat: API_URL / API_TOKEN
# NÃO seta COMPANY_ID.
$psArgs = @(
  "-NoProfile",
  "-ExecutionPolicy", "Bypass",
  "-Command",
  @"
`$env:DH_API_URL='$ApiUrl';
`$env:DH_API_TOKEN='$ApiToken';
`$env:DH_AGENT_PORT='$AgentPort';
`$env:DH_POLL_MS='$PollMs';

`$env:API_URL='$ApiUrl';
`$env:API_TOKEN='$ApiToken';

Remove-Item Env:COMPANY_ID -ErrorAction SilentlyContinue;

& '$startScript' 2>&1 | Tee-Object -FilePath '$LogPath'
"@
)

$action   = New-ScheduledTaskAction -Execute "powershell.exe" -Argument ($psArgs -join " ")
$trigger  = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit 0 -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)

try { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false | Out-Null } catch {}

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -RunLevel Highest | Out-Null
Start-ScheduledTask -TaskName $TaskName

Write-Host "Installed and started scheduled task: $TaskName"
Write-Host "API_URL: $ApiUrl"
Write-Host "Log: $LogPath"
