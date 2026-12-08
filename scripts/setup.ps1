# Set up Finance Tracker on Windows: check the tools, install, create settings, start.
# Usage: .\scripts\setup.ps1 [-Demo] [-NoStart] [-Port 3000]
# If Windows says scripts are disabled, follow your organisation's script policy, or use the manual steps
# in docs\it\setup-windows.md. Keep this file ASCII-only (Windows PowerShell 5.1 misreads other characters).
param(
  [switch]$Demo,
  [switch]$NoStart,
  [int]$Port = 3000
)
$ErrorActionPreference = "Stop"

function Step($text) { Write-Host "`n==> $text" -ForegroundColor Cyan }
function Fail($text) { Write-Host "`nSETUP FAILED: $text" -ForegroundColor Red; exit 1 }

Set-Location (Join-Path $PSScriptRoot "..")

Step "Checking Node.js"
$need = [int]((Get-Content .nvmrc -Raw).Trim().TrimStart("v"))
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Fail "Node.js is not installed. Install version $need from https://nodejs.org, open a new window, then run this again."
}
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { Fail "npm is missing. Reinstall Node.js from https://nodejs.org." }
$have = [int](node -p "process.versions.node.split('.')[0]")
if ($have -lt $need) { Fail "Node.js $need or newer is needed; this machine has $(node -v)." }
Write-Host "Node $(node -v), npm $(npm -v)"

Step "Checking port $Port"
try {
  $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
  $listener.Start()
  $listener.Stop()
} catch {
  Fail "Port $Port is in use. If the app is already running, stop it first (Ctrl+C in its window), or pick another port with -Port."
}
Write-Host "Port $Port is free"

Step "Installing dependencies"
npm ci
if ($LASTEXITCODE -ne 0) { Fail "npm ci failed. Check your internet connection or proxy, then see docs\it\troubleshooting.md." }

Step "Settings file"
if (Test-Path .env.local) {
  Write-Host ".env.local already exists; leaving it as it is."
} else {
  Copy-Item .env.example .env.local
  Write-Host "Created .env.local (every setting in it is optional)."
}

if ($Demo) {
  Step "Adding the fictional demo profile"
  npm run seed:demo
  if ($LASTEXITCODE -ne 0) { Fail "Creating the demo profile failed." }
}

Step "Done"
if ($NoStart) {
  Write-Host "Start the app with: npm run dev -- --port $Port"
  exit 0
}
Write-Host "Opening on http://127.0.0.1:$Port (Ctrl+C stops it)"
npm run dev -- --port $Port
