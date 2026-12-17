# Shared helpers for the Windows home-server scripts (dot-sourced; not run on its own).
# Keep this file ASCII-only: Windows PowerShell 5.1 misreads other characters.
#
# Layout under $Root (default C:\Finance):
#   repo\              git clone used to fetch updates
#   releases\<sha8>\   one built copy of the app per deployed commit
#   current.txt        the sha8 of the release that runs
#   shared\.env.local  settings and secrets (copied into each release)
#   logs\              server and deploy logs
#   deploying.flag     present while a deploy has the server stopped

$ErrorActionPreference = "Stop"
Set-StrictMode -Version 2

$script:Port = 3000

function Write-Log($Root, $Name, $Text) {
  $line = "{0}  {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Text
  Write-Host $line
  $dir = Join-Path $Root "logs"
  if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
  Add-Content -Path (Join-Path $dir ("{0}-{1}.log" -f $Name, (Get-Date -Format "yyyy-MM"))) -Value $line -Encoding ASCII
}

# KEY=value lines of an env file as a hashtable (blank lines and # comments skipped, quotes stripped).
function Read-EnvFile($Path) {
  $vars = @{}
  if (-not (Test-Path $Path)) { return $vars }
  foreach ($raw in Get-Content -Path $Path) {
    $line = $raw.Trim()
    if ($line -eq "" -or $line.StartsWith("#")) { continue }
    $i = $line.IndexOf("=")
    if ($i -lt 1) { continue }
    $key = $line.Substring(0, $i).Trim()
    $value = $line.Substring($i + 1).Trim()
    if ($value.Length -ge 2 -and (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'")))) {
      $value = $value.Substring(1, $value.Length - 2)
    }
    $vars[$key] = $value
  }
  return $vars
}

function Get-SharedEnv($Root) { return Read-EnvFile (Join-Path $Root "shared\.env.local") }

# The data folder from shared\.env.local. Must be absolute: the server's working folder changes per release.
function Get-DataDir($Root) {
  $envVars = Get-SharedEnv $Root
  $dir = $envVars["DATA_DIR"]
  if (-not $dir) { throw "DATA_DIR is not set in $Root\shared\.env.local" }
  if (-not [System.IO.Path]::IsPathRooted($dir)) { throw "DATA_DIR must be a full path such as C:\Users\you\FinanceData (it is '$dir')." }
  return $dir
}

function Get-CurrentRelease($Root) {
  $file = Join-Path $Root "current.txt"
  if (-not (Test-Path $file)) { return $null }
  $sha = (Get-Content -Path $file -Raw).Trim()
  if ($sha -eq "") { return $null }
  return $sha
}

function Set-CurrentRelease($Root, $Sha) {
  $file = Join-Path $Root "current.txt"
  $tmp = "$file.tmp"
  Set-Content -Path $tmp -Value $Sha -Encoding ASCII -NoNewline
  Move-Item -Path $tmp -Destination $file -Force
}

function Get-ReleaseDir($Root, $Sha) { return Join-Path $Root ("releases\" + $Sha) }

# The app's health check: $null when it doesn't answer, else the parsed JSON ({ ok, release }).
function Get-Health {
  try {
    return Invoke-RestMethod -Uri ("http://127.0.0.1:{0}/api/health" -f $script:Port) -TimeoutSec 10 -UseBasicParsing
  } catch {
    return $null
  }
}

# Wait until the app answers healthy (and, if given, reports this release). True on success.
function Wait-Healthy($Release, $TimeoutSec) {
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  while ((Get-Date) -lt $deadline) {
    $h = Get-Health
    if ($h -and $h.ok -and (-not $Release -or $h.release -eq $Release)) { return $true }
    Start-Sleep -Seconds 2
  }
  return $false
}

# Start the "Finance server" task (run-server.ps1) if it isn't running: it is what starts the app.
# On a first install nothing has started it yet, so a health check would wait for nothing.
function Start-ServerKeeper($Root) {
  try {
    $task = Get-ScheduledTask -TaskName "Finance server" -ErrorAction Stop
    if ("$($task.State)" -eq "Running") { return }
    Start-ScheduledTask -TaskName "Finance server" -ErrorAction Stop
    Write-Log $Root "deploy" "Started the 'Finance server' task."
  } catch {
    Write-Log $Root "deploy" ("Couldn't start the 'Finance server' task: " + $_.Exception.Message)
  }
}

# Process ids listening on the app's port.
function Get-PortOwners {
  try {
    return @(Get-NetTCPConnection -LocalPort $script:Port -State Listen -ErrorAction Stop | Select-Object -ExpandProperty OwningProcess -Unique)
  } catch {
    return @()
  }
}

# Stop the app (the node process and anything else holding the port) and wait until the port is free.
function Stop-AppServer($Root) {
  $pidFile = Join-Path $Root "server.pid"
  $ids = @(Get-PortOwners)
  if (Test-Path $pidFile) {
    $saved = (Get-Content -Path $pidFile -Raw).Trim()
    if ($saved -match '^\d+$') { $ids += [int]$saved }
  }
  foreach ($id in ($ids | Select-Object -Unique)) {
    if ($id -gt 0) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }
  }
  $deadline = (Get-Date).AddSeconds(30)
  while (@(Get-PortOwners).Count -gt 0) {
    if ((Get-Date) -gt $deadline) { throw "Port $($script:Port) is still in use after 30 seconds." }
    Start-Sleep -Milliseconds 500
  }
}
