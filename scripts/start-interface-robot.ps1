param([switch]$NoBrowser)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root

try {
  # Explorer may have an older environment than the user's current settings.
  $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" +
    [Environment]::GetEnvironmentVariable("Path", "User") + ";" + $env:Path
  if (-not $env:OPENAI_API_KEY) {
    $env:OPENAI_API_KEY = [Environment]::GetEnvironmentVariable("OPENAI_API_KEY", "User")
  }

  $port = $env:PORT
  if (-not $port -and (Test-Path -LiteralPath ".env")) {
    $line = Get-Content -LiteralPath ".env" | Where-Object { $_ -match '^\s*PORT\s*=\s*"?(\d+)"?\s*(?:#.*)?$' } | Select-Object -Last 1
    if ($line -match '^\s*PORT\s*=\s*"?(\d+)"?') { $port = $Matches[1] }
  }
  if (-not $port) { $port = "3000" }
  if ($port -notmatch '^\d+$' -or [int]$port -lt 1 -or [int]$port -gt 65535) {
    throw "PORT must be a number from 1 to 65535."
  }
  $url = "http://127.0.0.1:$port"

  function Test-Robot {
    try {
      $health = Invoke-RestMethod -Uri "$url/health" -TimeoutSec 2
      $page = Invoke-WebRequest -Uri "$url/" -UseBasicParsing -TimeoutSec 2
      return $health.ok -eq $true -and $page.Content -match "<title>Edge Tracker</title>"
    } catch {
      return $false
    }
  }

  $opencode = Get-Command opencode.cmd -ErrorAction SilentlyContinue
  if (-not $opencode) { throw "OpenCode was not found. Install OpenCode or add it to your PATH." }
  $status = (& $opencode.Source service status 2>$null | Out-String).Trim()
  if ($LASTEXITCODE -ne 0) { throw "Could not check the OpenCode service." }
  if ($status -eq "stopped") {
    Write-Host "Starting OpenCode..."
    & $opencode.Source service start
    if ($LASTEXITCODE -ne 0) { throw "Could not start the OpenCode service." }
  }

  if (Test-Robot) {
    if (-not $NoBrowser) { Start-Process $url }
    Write-Host "Interface Robot is already running at $url"
    exit 0
  }

  $listener = Get-NetTCPConnection -LocalPort ([int]$port) -State Listen -ErrorAction SilentlyContinue
  if ($listener) { throw "Port $port is already in use by another application." }

  $bun = Get-Command bun.exe -ErrorAction SilentlyContinue
  $npx = Get-Command npx.cmd -ErrorAction SilentlyContinue
  if (-not $bun -and -not $npx) { throw "Bun or Node.js with npx is required to start the app." }

  function Invoke-Bun([string[]]$Arguments) {
    if ($bun) { & $bun.Source @Arguments }
    else { & $npx.Source --yes bun @Arguments }
    if ($LASTEXITCODE -ne 0) { throw "Bun command failed." }
  }

  if (-not (Test-Path -LiteralPath "node_modules/@opencode/sdk")) {
    Write-Host "Installing project dependencies..."
    Invoke-Bun -Arguments @("install", "--frozen-lockfile")
  }
  if (-not (Test-Path -LiteralPath "client/dist/index.html")) {
    Write-Host "Building Interface Robot..."
    Invoke-Bun -Arguments @("run", "build")
  }

  $logDirectory = Join-Path $root "data/launcher"
  New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
  $logName = [guid]::NewGuid().ToString("N")
  $stdout = Join-Path $logDirectory "$logName.out.log"
  $stderr = Join-Path $logDirectory "$logName.err.log"
  Write-Host "Starting Interface Robot..."
  if ($bun) {
    $process = Start-Process -FilePath $bun.Source -ArgumentList @("run", "start") -WorkingDirectory $root `
      -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
  } else {
    $process = Start-Process -FilePath $env:ComSpec -ArgumentList @("/d", "/c", "npx --yes bun run start") `
      -WorkingDirectory $root -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
  }
  $deadline = [DateTime]::UtcNow.AddSeconds(45)
  while ([DateTime]::UtcNow -lt $deadline) {
    if (Test-Robot) {
      if (-not $NoBrowser) { Start-Process $url }
      Write-Host "Interface Robot is ready at $url"
      exit 0
    }
    $process.Refresh()
    if ($process.HasExited) {
      $detail = if (Test-Path -LiteralPath $stderr) { (Get-Content -LiteralPath $stderr -Tail 8) -join "`n" } else { "" }
      throw "Interface Robot could not start. $detail"
    }
    Start-Sleep -Milliseconds 300
  }
  throw "Interface Robot did not start within 45 seconds. Check $stderr"
} catch {
  Write-Host "Could not start Interface Robot: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
