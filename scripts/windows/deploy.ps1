# Deploy the latest "production" commit to this PC, safely:
#   1. fetch; skip if it's already live (with -IfNew)   2. check GitHub CI passed for that commit
#   3. build it in its own folder while the old release keeps serving
#   4. stop the server, copy every database aside, run migrations, switch, start, health check
#   5. if anything fails after the stop: put the databases back and restart the old release
# Usage: .\deploy.ps1 [-Root C:\Finance] [-Ref production] [-IfNew] [-SkipCiCheck] [-TestRollback]
# -TestRollback goes through a whole deploy, then rolls back as if the health check failed.
# Keep this file ASCII-only (Windows PowerShell 5.1 misreads other characters).
param(
  [string]$Root = "C:\Finance",
  [string]$Ref = "production",
  [switch]$IfNew,
  [switch]$SkipCiCheck,
  [switch]$TestRollback
)

. (Join-Path $PSScriptRoot "common.ps1")

$repo = Join-Path $Root "repo"
$flag = Join-Path $Root "deploying.flag"
$lock = Join-Path $Root "deploy.lock"
$failedFile = Join-Path $Root "failed.txt"
$logs = Join-Path $Root "logs"
if (-not (Test-Path $logs)) { New-Item -ItemType Directory -Path $logs | Out-Null }
$buildLog = Join-Path $logs ("build-{0}.log" -f (Get-Date -Format "yyyy-MM-dd_HHmmss"))

function Log($text) { Write-Log $Root "deploy" $text }

# Run a command through cmd so its output (and stderr) goes to the build log without tripping PowerShell.
function Invoke-Logged($Command) {
  Add-Content -Path $buildLog -Value "`r`n> $Command" -Encoding ASCII
  cmd /c "$Command >> `"$buildLog`" 2>&1"
  if ($LASTEXITCODE -ne 0) { throw "This step failed: $Command (details in $buildLog)" }
}

function Copy-Databases($DataDir, $Dest) {
  New-Item -ItemType Directory -Path $Dest -Force | Out-Null
  $reg = Join-Path $DataDir "profiles.json"
  if (Test-Path $reg) { Copy-Item $reg (Join-Path $Dest "profiles.json") -Force }
  $profiles = Join-Path $DataDir "profiles"
  if (Test-Path $profiles) {
    foreach ($p in Get-ChildItem -Path $profiles -Directory) {
      $to = Join-Path $Dest ("profiles\" + $p.Name)
      New-Item -ItemType Directory -Path $to -Force | Out-Null
      # finance.db plus any journal left by a hard stop: both are needed for a consistent copy.
      Get-ChildItem -Path $p.FullName -File -Filter "finance.db*" | Copy-Item -Destination $to -Force
    }
  }
}

function Restore-Databases($Backup, $DataDir) {
  Copy-Item (Join-Path $Backup "profiles.json") (Join-Path $DataDir "profiles.json") -Force -ErrorAction SilentlyContinue
  $profiles = Join-Path $Backup "profiles"
  if (-not (Test-Path $profiles)) { return }
  foreach ($p in Get-ChildItem -Path $profiles -Directory) {
    $to = Join-Path $DataDir ("profiles\" + $p.Name)
    Get-ChildItem -Path $to -File -Filter "finance.db*" -ErrorAction SilentlyContinue | Remove-Item -Force
    Get-ChildItem -Path $p.FullName -File | Copy-Item -Destination $to -Force
  }
}

# "owner/repo" from the clone's GitHub address.
function Get-GitHubRepo {
  $url = (git -C $repo remote get-url origin).Trim()
  if ($url -match 'github\.com[:/]([^/]+)/([^/]+?)(\.git)?$') { return "$($Matches[1])/$($Matches[2])" }
  throw "The clone's origin isn't a GitHub address: $url"
}

# "passed", "pending" or "failed" for every CI check on this commit.
function Get-CiState($Sha) {
  $uri = "https://api.github.com/repos/{0}/commits/{1}/check-runs?per_page=100" -f (Get-GitHubRepo), $Sha
  $res = Invoke-RestMethod -Uri $uri -Headers @{ "User-Agent" = "finance-deploy"; "Accept" = "application/vnd.github+json" } -UseBasicParsing
  if ($res.total_count -eq 0) { return "pending" }
  foreach ($run in $res.check_runs) {
    if ($run.status -ne "completed") { return "pending" }
    if (@("success", "skipped", "neutral") -notcontains $run.conclusion) { return "failed" }
  }
  return "passed"
}

# ---------------------------------------------------------------- one deploy at a time
if (Test-Path $lock) {
  if ((Get-Item $lock).LastWriteTime -gt (Get-Date).AddHours(-1)) { Write-Host "Another deploy is running."; exit 0 }
  Remove-Item $lock -Force  # left over from a crash over an hour ago
}
Set-Content -Path $lock -Value $PID -Encoding ASCII

$stoppedServer = $false
$backup = $null
$old = Get-CurrentRelease $Root
$short = $null
try {
  if (-not (Test-Path (Join-Path $repo ".git"))) { throw "No clone at $repo. Run install-server.ps1 first." }
  git -C $repo fetch --quiet origin $Ref
  if ($LASTEXITCODE -ne 0) { throw "git fetch failed." }
  $sha = (git -C $repo rev-parse "origin/$Ref").Trim()
  $short = $sha.Substring(0, 8)

  if ($IfNew) {
    if ($short -eq $old) { exit 0 }
    if ((Test-Path $failedFile) -and ((Get-Content $failedFile -Raw).Trim() -eq $short)) { exit 0 }  # already failed once; needs a new commit
  }
  Log "Deploying $short (live now: $(if ($old) { $old } else { 'nothing' }))."

  if (-not $SkipCiCheck) {
    $ci = Get-CiState $sha
    if ($ci -eq "pending") { Log "CI hasn't finished for $short yet; will try again later."; exit 0 }
    if ($ci -eq "failed") { Set-Content $failedFile $short -Encoding ASCII; throw "CI failed for $short. Not deploying it." }
  }

  # ---- build in its own folder; the live release keeps serving meanwhile
  $dir = Get-ReleaseDir $Root $short
  if (Test-Path $dir) {
    if ($short -eq $old) { throw "$short is already the live release." }
    Remove-Item $dir -Recurse -Force
  }
  New-Item -ItemType Directory -Path (Join-Path $Root "releases") -Force | Out-Null
  Invoke-Logged "git clone --quiet --no-checkout `"$repo`" `"$dir`""
  Invoke-Logged "git -C `"$dir`" checkout --quiet $sha"
  Copy-Item (Join-Path $Root "shared\.env.local") (Join-Path $dir ".env.local") -Force
  Remove-Item Env:NODE_ENV -ErrorAction SilentlyContinue  # npm ci must install the build tools too
  $env:NEXT_DEPLOYMENT_ID = $short                         # old browser tabs reload instead of failing
  Push-Location $dir
  try {
    Log "Installing and building $short (log: $buildLog)."
    Invoke-Logged "npm ci --no-audit --no-fund"
    Invoke-Logged "npm run build"
  } finally { Pop-Location }

  # ---- switch over
  $dataDir = Get-DataDir $Root
  New-Item -ItemType File -Path $flag -Force | Out-Null
  Stop-AppServer $Root
  $stoppedServer = $true
  $backup = Join-Path $dataDir ("deploy-backups\" + (Get-Date -Format "yyyy-MM-dd_HHmmss") + "_before_" + $short)
  Copy-Databases $dataDir $backup
  Log "Server stopped; databases copied to $backup."

  Push-Location $dir
  try { Invoke-Logged "npm run db:migrate" } finally { Pop-Location }
  Set-CurrentRelease $Root $short
  Remove-Item $flag -Force
  if ($TestRollback) { Log "TestRollback: treating the health check as failed."; throw "Health check skipped for -TestRollback." }
  Start-ServerKeeper $Root
  if (-not (Wait-Healthy $short 180)) { throw "Release $short didn't pass its health check within 3 minutes." }

  Log "Release $short is live."
  Remove-Item $failedFile -ErrorAction SilentlyContinue
  # The scheduled tasks run the scripts from the clone: bring them up to date with what's live.
  git -C $repo checkout --quiet --detach $sha

  # ---- tidy: keep the live release and the 2 newest others; the 10 newest database copies
  Get-ChildItem (Join-Path $Root "releases") -Directory | Where-Object { $_.Name -ne $short } |
    Sort-Object LastWriteTime -Descending | Select-Object -Skip 2 | ForEach-Object { Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
  Get-ChildItem (Join-Path $dataDir "deploy-backups") -Directory | Sort-Object Name -Descending |
    Select-Object -Skip 10 | ForEach-Object { Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
  exit 0
} catch {
  Log ("DEPLOY FAILED: " + $_.Exception.Message)
  if ($short -and -not $TestRollback) { Set-Content $failedFile $short -Encoding ASCII }
  if ($stoppedServer) {
    New-Item -ItemType File -Path $flag -Force | Out-Null
    Stop-AppServer $Root
    if ($backup) { Restore-Databases $backup $dataDir; Log "Databases put back from $backup." }
    if ($old) { Set-CurrentRelease $Root $old; Log "Switched back to $old." }
    Remove-Item $flag -Force
    if ($old) {
      if (Wait-Healthy $old 180) { Log "Release $old is live again." }
      else { Log "Release $old didn't come back. Check logs\app-*.err.log." }
    }
  }
  exit 1
} finally {
  Remove-Item $flag -ErrorAction SilentlyContinue
  Remove-Item $lock -ErrorAction SilentlyContinue
}
