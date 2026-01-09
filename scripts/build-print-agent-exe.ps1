$ErrorActionPreference = "Stop"

function Download-File {
  param(
    [Parameter(Mandatory=$true)][string]$Url,
    [Parameter(Mandatory=$true)][string]$OutPath
  )
  if (Test-Path $OutPath) { return }
  Write-Host "Downloading $Url"
  Invoke-WebRequest -Uri $Url -OutFile $OutPath
}

# 1) Build headless agent host EXE (for Windows Service wrapper)
Push-Location (Join-Path $PSScriptRoot "..\\print-agent")
try {
  if (-not (Test-Path ".\\node_modules")) { npm install }
  npm run build:setup-exe
  if ($LASTEXITCODE -ne 0) { throw "Failed to build agent host exe" }

  $hostSrc = Resolve-Path ".\\dist\\DeliveryHubPrintAgentSetup.exe"
  $serviceDir = Resolve-Path (Join-Path $PSScriptRoot "..\\print-agent-app\\src\\service")
  $hostDst = Join-Path $serviceDir "DeliveryHubPrintAgentHost.exe"
  Copy-Item -Force $hostSrc $hostDst
  Write-Host "Copied host exe to: $hostDst"
} finally {
  Pop-Location
}

# 2) Download WinSW (service wrapper) and generate its config
$serviceDir = Resolve-Path (Join-Path $PSScriptRoot "..\\print-agent-app\\src\\service")
$winswExe = Join-Path $serviceDir "DeliveryHubPrintAgentService.exe"
$winswXml = Join-Path $serviceDir "DeliveryHubPrintAgentService.xml"

Download-File -Url "https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW-x64.exe" -OutPath $winswExe

$xml = @"
<service>
  <id>DeliveryHubPrintAgent</id>
  <name>DeliveryHub Print Agent</name>
  <description>DeliveryHub Print Agent (Windows spooler bridge)</description>
  <workingdirectory>%BASE%</workingdirectory>
  <executable>%BASE%\\DeliveryHubPrintAgentHost.exe</executable>
  <arguments>--run</arguments>
  <startmode>Automatic</startmode>
  <logpath>%BASE%\\logs</logpath>
  <log mode="roll-by-size">
    <sizeThreshold>10240</sizeThreshold>
    <keepFiles>5</keepFiles>
  </log>
</service>
"@

Set-Content -Encoding UTF8 -Path $winswXml -Value $xml

# 3) Build modern Windows installer (GUI) for Print Agent using Electron Builder (NSIS)
Push-Location (Join-Path $PSScriptRoot "..\\print-agent-app")
try {
  if (-not (Test-Path ".\\node_modules")) { npm install }

  npm run dist
  if ($LASTEXITCODE -ne 0) { throw "Failed to build Print Agent installer" }

  $src = Resolve-Path ".\\dist\\DeliveryHubPrintAgentSetup.exe"
  $dstDir = Resolve-Path (Join-Path $PSScriptRoot "..\\server\\downloads")
  $dst = Join-Path $dstDir "DeliveryHubPrintAgentSetup.exe"
  Copy-Item -Force $src $dst
  Write-Host "Copied installer to: $dst"
} finally {
  Pop-Location
}
