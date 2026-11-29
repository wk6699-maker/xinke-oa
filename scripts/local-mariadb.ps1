[CmdletBinding()]
param(
  [ValidateSet('Start', 'Stop', 'Status')]
  [string]$Action = 'Status'
)

$ErrorActionPreference = 'Stop'
$root = Join-Path $env:LOCALAPPDATA 'XinkeOA\mariadb-11.8.6'
$binary = Join-Path $root 'mariadb-11.8.6-winx64\bin\mariadbd.exe'
$config = Join-Path $root 'instance\my.ini'
$clientConfig = Join-Path $root 'instance\admin.ini'
$admin = Join-Path $root 'mariadb-11.8.6-winx64\bin\mariadb-admin.exe'

foreach ($path in @($binary, $config, $clientConfig, $admin)) {
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
    throw "Local database setup is incomplete: $path"
  }
}

function Get-LocalDatabaseProcess {
  @(Get-CimInstance Win32_Process -Filter "Name = 'mariadbd.exe'" |
    Where-Object {
      $_.ExecutablePath -eq $binary -and
      $_.CommandLine -and $_.CommandLine.Contains($config)
    })
}

$processes = @(Get-LocalDatabaseProcess)
if ($Action -eq 'Status') {
  if ($processes.Count -eq 0) {
    Write-Output 'Local MariaDB is stopped.'
    exit 0
  }
  & $admin "--defaults-extra-file=$clientConfig" '--protocol=tcp' 'ping'
  if ($LASTEXITCODE -ne 0) { throw 'Local MariaDB process exists but is not ready.' }
  Write-Output 'Local MariaDB is running on 127.0.0.1:3307.'
  exit 0
}

if ($Action -eq 'Stop') {
  if ($processes.Count -eq 0) {
    Write-Output 'Local MariaDB is already stopped.'
    exit 0
  }
  & $admin "--defaults-extra-file=$clientConfig" '--protocol=tcp' 'shutdown'
  if ($LASTEXITCODE -ne 0) { throw 'Local MariaDB shutdown failed.' }
  foreach ($process in $processes) {
    Wait-Process -Id $process.ProcessId -Timeout 30 -ErrorAction SilentlyContinue
  }
  if (@(Get-LocalDatabaseProcess).Count) { throw 'Local MariaDB did not stop.' }
  Write-Output 'Local MariaDB stopped.'
  exit 0
}

if ($processes.Count -eq 0) {
  if (Get-NetTCPConnection -State Listen -LocalPort 3307 -ErrorAction SilentlyContinue) {
    throw 'Port 3307 is occupied; no existing service was modified.'
  }
  $process = Start-Process -FilePath $binary -ArgumentList "`"--defaults-file=$config`"" -WindowStyle Hidden -PassThru
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    Start-Sleep -Seconds 1
    $process.Refresh()
    if ($process.HasExited) { throw 'Local MariaDB exited; inspect instance/server.err.' }
    & $admin "--defaults-extra-file=$clientConfig" '--protocol=tcp' 'ping' 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) {
      Write-Output 'Local MariaDB started on 127.0.0.1:3307.'
      exit 0
    }
  }
  throw 'Local MariaDB startup timed out; inspect instance/server.err.'
}

& $admin "--defaults-extra-file=$clientConfig" '--protocol=tcp' 'ping'
if ($LASTEXITCODE -ne 0) { throw 'Existing local MariaDB process is not ready.' }
Write-Output 'Local MariaDB is already running on 127.0.0.1:3307.'
