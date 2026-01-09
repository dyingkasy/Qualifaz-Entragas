$ErrorActionPreference = "Stop"

if (-not $env:DH_API_URL) { $env:DH_API_URL = "http://localhost:4000" }
if (-not $env:DH_API_TOKEN) { throw "Set DH_API_TOKEN (external token with print:jobs:read,print:jobs:ack)" }
if (-not $env:DH_POLL_MS) { $env:DH_POLL_MS = "2000" }
if (-not $env:DH_AGENT_PORT) { $env:DH_AGENT_PORT = "43110" }

Write-Host "Starting DeliveryHub Print Agent..."
Write-Host "DH_API_URL=$env:DH_API_URL"
Write-Host "DH_POLL_MS=$env:DH_POLL_MS"
Write-Host "DH_AGENT_PORT=$env:DH_AGENT_PORT"

Push-Location (Join-Path $PSScriptRoot "..\\print-agent")
try {
  node .\\agent.js
} finally {
  Pop-Location
}
