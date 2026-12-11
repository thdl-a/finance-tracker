# One-time setup of this PC as the app's home server. Run in PowerShell **as administrator**:
#   powershell -ExecutionPolicy Bypass -File .\scripts\windows\install-server.ps1 -DataDir C:\Users\you\FinanceData
# What it does (safe to run again):
#   - creates C:\Finance (repo clone, releases, logs, shared settings)
#   - creates shared\.env.local from .env.example if it doesn't exist, with DATA_DIR filled in
#   - registers two scheduled tasks for your account, running whether or not you're signed in:
#       "Finance server"        at startup: keeps the app running (run-server.ps1)
#       "Finance deploy check"  every 10 minutes: deploys a new "production" commit (deploy.ps1 -IfNew)
#   - with -FirstDeploy: builds and starts the app now
# Keep this file ASCII-only (Windows PowerShell 5.1 misreads other characters).
param(
  [string]$Root = "C:\Finance",
  [Parameter(Mandatory = $true)][string]$DataDir,
  [string]$RepoUrl = "",
  [string]$Ref = "production",
  [switch]$FirstDeploy,
  [switch]$NoDeployTask
)
. (Join-Path $PSScriptRoot "common.ps1")

function Step($text) { Write-Host "`n==> $text" -ForegroundColor Cyan }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw "Run this in PowerShell opened as administrator (needed to register startup tasks)." }
if (-not [System.IO.Path]::IsPathRooted($DataDir)) { throw "-DataDir must be a full path, such as C:\Users\you\FinanceData." }
foreach ($tool in @("node", "npm", "git")) {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "$tool isn't installed (or this window was opened before it was)." }
}

Step "Folders"
foreach ($d in @($Root, (Join-Path $Root "releases"), (Join-Path $Root "logs"), (Join-Path $Root "shared"), $DataDir)) {
  if (-not (Test-Path $d)) { New-Item -ItemType Directory -Path $d | Out-Null; Write-Host "Created $d" }
}

Step "Code"
$repo = Join-Path $Root "repo"
$here = Resolve-Path (Join-Path $PSScriptRoot "..\..")
if (-not $RepoUrl) { $RepoUrl = (git -C $here remote get-url origin).Trim() }
if (Test-Path (Join-Path $repo ".git")) { Write-Host "Clone already at $repo" }
else { git clone --quiet $RepoUrl $repo; if ($LASTEXITCODE -ne 0) { throw "git clone failed." }; Write-Host "Cloned into $repo" }

Step "Settings"
$shared = Join-Path $Root "shared\.env.local"
if (Test-Path $shared) {
  Write-Host "$shared already exists; leaving it as it is."
} else {
  $lines = Get-Content (Join-Path $here ".env.example") | ForEach-Object {
    if ($_ -match '^#?\s*DATA_DIR=') { "DATA_DIR=$DataDir" } else { $_ }
  }
  if (-not ($lines -match '^DATA_DIR=')) { $lines += "DATA_DIR=$DataDir" }
  Set-Content -Path $shared -Value $lines -Encoding ASCII
  Write-Host "Created $shared. Open it and fill in ALLOWED_HOSTS (and the backup settings)."
}
# Only your account (and administrators/SYSTEM) may read the settings and the data.
icacls $DataDir /inheritance:r /grant:r "${env:USERNAME}:(OI)(CI)F" "Administrators:(OI)(CI)F" "SYSTEM:(OI)(CI)F" 2>&1 | Out-Null
icacls $shared /inheritance:r /grant:r "${env:USERNAME}:F" "Administrators:F" "SYSTEM:F" 2>&1 | Out-Null

Step "Startup tasks"
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
# S4U: runs as you without storing your password, whether or not you're signed in.
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType S4U -RunLevel Limited
$ps = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
$scripts = Join-Path $here "scripts\windows"

# The server keeper runs from the clone's copy of the scripts, so updates reach them too.
$serverAction = New-ScheduledTaskAction -Execute $ps -Argument ("-NoProfile -ExecutionPolicy Bypass -File `"{0}`" -Root `"{1}`"" -f (Join-Path $repo "scripts\windows\run-server.ps1"), $Root)
$serverSettings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName "Finance server" -Action $serverAction -Trigger (New-ScheduledTaskTrigger -AtStartup) `
  -Principal $principal -Settings $serverSettings -Description "Keeps the Finance app running (run-server.ps1)." -Force | Out-Null
Write-Host "Registered 'Finance server' (starts at boot)."

if (-not $NoDeployTask) {
  $deployAction = New-ScheduledTaskAction -Execute $ps -Argument ("-NoProfile -ExecutionPolicy Bypass -File `"{0}`" -Root `"{1}`" -Ref {2} -IfNew" -f (Join-Path $repo "scripts\windows\deploy.ps1"), $Root, $Ref)
  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) -RepetitionInterval (New-TimeSpan -Minutes 10)
  $deploySettings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 50) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName "Finance deploy check" -Action $deployAction -Trigger $trigger `
    -Principal $principal -Settings $deploySettings -Description "Deploys a new production commit (deploy.ps1 -IfNew)." -Force | Out-Null
  Write-Host "Registered 'Finance deploy check' (every 10 minutes)."
}

if ($FirstDeploy) {
  Step "First deploy"
  & (Join-Path $repo "scripts\windows\deploy.ps1") -Root $Root -Ref $Ref
  if ($LASTEXITCODE -ne 0) { throw "The first deploy failed. See $Root\logs." }
  Start-ScheduledTask -TaskName "Finance server"
  if (Wait-Healthy $null 120) { Write-Host "The app is running on http://127.0.0.1:$($script:Port)" } else { Write-Host "The app didn't answer yet. See $Root\logs." }
}

Step "Done"
$current = Get-CurrentRelease $Root
if ($current) {
  Write-Host "Next, set the passcode:  cd `"$(Get-ReleaseDir $Root $current)`"; npm run passcode"
} else {
  Write-Host "Next, run deploy.ps1 (or this script with -FirstDeploy), then set the passcode in the release folder: npm run passcode"
}
Write-Host "Then share it on your tailnet:  tailscale serve --bg http://127.0.0.1:$($script:Port)"
