# Keeps the app running on this PC: starts the current release, restarts it if it stops.
# Started at boot by the "Finance server" scheduled task (see install-server.ps1).
# Keep this file ASCII-only (Windows PowerShell 5.1 misreads other characters).
param([string]$Root = "C:\Finance")

. (Join-Path $PSScriptRoot "common.ps1")

$pidFile = Join-Path $Root "server.pid"
$flag = Join-Path $Root "deploying.flag"
Write-Log $Root "server" "Server keeper started."

while ($true) {
  # A deploy has the server stopped on purpose: wait for it to finish.
  if (Test-Path $flag) { Start-Sleep -Seconds 2; continue }

  $release = Get-CurrentRelease $Root
  if (-not $release) { Write-Log $Root "server" "No release yet (current.txt is missing). Run deploy.ps1."; Start-Sleep -Seconds 30; continue }
  $dir = Get-ReleaseDir $Root $release
  $next = Join-Path $dir "node_modules\next\dist\bin\next"
  if (-not (Test-Path $next)) { Write-Log $Root "server" "Release $release isn't built ($next missing)."; Start-Sleep -Seconds 30; continue }

  if (@(Get-PortOwners).Count -gt 0) {
    Write-Log $Root "server" "Port $($script:Port) is already in use; waiting."
    Start-Sleep -Seconds 10
    continue
  }

  # Settings: shared\.env.local (Next also reads the copy inside the release), plus what must be set here.
  $envVars = Get-SharedEnv $Root
  foreach ($k in $envVars.Keys) { [Environment]::SetEnvironmentVariable($k, $envVars[$k], "Process") }
  $env:NODE_ENV = "production"
  $env:PORT = "$($script:Port)"
  $env:APP_RELEASE = $release
  Remove-Item Env:MIGRATIONS_DIR -ErrorAction SilentlyContinue  # resolved from the release folder

  $logs = Join-Path $Root "logs"
  if (-not (Test-Path $logs)) { New-Item -ItemType Directory -Path $logs | Out-Null }
  # One pair of log files per start (redirected output overwrites, so never reuse a name); keep 30 days.
  Get-ChildItem -Path $logs -Filter "app-*.log" | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-30) } | Remove-Item -ErrorAction SilentlyContinue
  $stamp = Get-Date -Format "yyyy-MM-dd_HHmmss"
  $node = (Get-Command node).Source
  Write-Log $Root "server" "Starting release $release on 127.0.0.1:$($script:Port)."
  $proc = Start-Process -FilePath $node -ArgumentList @("`"$next`"", "start", "--hostname", "127.0.0.1", "--port", "$($script:Port)") `
    -WorkingDirectory $dir -NoNewWindow -PassThru `
    -RedirectStandardOutput (Join-Path $logs "app-$stamp.out.log") -RedirectStandardError (Join-Path $logs "app-$stamp.err.log")
  $null = $proc.Handle  # Windows PowerShell only reports ExitCode if the handle was opened early
  Set-Content -Path $pidFile -Value $proc.Id -Encoding ASCII

  # The first request starts the app's daily jobs (Next runs instrumentation on the first request).
  if (Wait-Healthy $release 120) { Write-Log $Root "server" "Release $release is up." }
  else { Write-Log $Root "server" "Release $release didn't answer its health check within 2 minutes." }

  $proc.WaitForExit()
  Write-Log $Root "server" ("Server stopped (exit code {0})." -f $proc.ExitCode)
  Remove-Item $pidFile -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 5
}
