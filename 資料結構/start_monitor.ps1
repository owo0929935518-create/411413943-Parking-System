$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$runtimePath = Join-Path $PSScriptRoot '.monitor-runtime.json'
$sourceUrl = 'http://127.0.0.1:8000/api/status'
$healthUrl = 'http://127.0.0.1:8001/health'
$python = (Get-Command python -ErrorAction Stop).Source
$tunnel = (Get-Command cloudflared -ErrorAction Stop).Source

function Test-Endpoint([string]$Url, [string]$Property, [string]$Expected) {
    try {
        $response = Invoke-RestMethod -Uri $Url -TimeoutSec 3
        if ($Property) { return $response.$Property -eq $Expected }
        return $null -ne $response.spaces
    } catch { return $false }
}

if (-not (Test-Endpoint $sourceUrl '' '')) {
    Start-Process -FilePath $python -ArgumentList @('-B', ('"' + (Join-Path $PSScriptRoot 'web.py') + '"')) -WindowStyle Hidden -WorkingDirectory $PSScriptRoot -RedirectStandardOutput (Join-Path $PSScriptRoot '.monitor-admin.log') -RedirectStandardError (Join-Path $PSScriptRoot '.monitor-admin-error.log') | Out-Null
    for ($attempt = 0; $attempt -lt 15; $attempt++) {
        if (Test-Endpoint $sourceUrl '' '') { break }
        Start-Sleep -Milliseconds 500
    }
    if (-not (Test-Endpoint $sourceUrl '' '')) { throw 'Parking server unavailable on port 8000. Check .monitor-admin-error.log.' }
}

$monitorPid = $null
if (-not (Test-Endpoint $healthUrl 'app' 'parking-monitor')) {
    $monitorProcess = Start-Process -FilePath $python -ArgumentList @('-B', ('"' + (Join-Path $PSScriptRoot 'monitor.py') + '"')) -WindowStyle Hidden -WorkingDirectory $PSScriptRoot -PassThru -RedirectStandardOutput (Join-Path $PSScriptRoot '.monitor-server.log') -RedirectStandardError (Join-Path $PSScriptRoot '.monitor-server-error.log')
    $monitorPid = $monitorProcess.Id
    for ($attempt = 0; $attempt -lt 15; $attempt++) {
        if (Test-Endpoint $healthUrl 'app' 'parking-monitor') { break }
        Start-Sleep -Milliseconds 500
    }
    if (-not (Test-Endpoint $healthUrl 'app' 'parking-monitor')) { throw 'Read-only monitor unavailable. Check .monitor-server-error.log.' }
}

if (Test-Path -LiteralPath $runtimePath) {
    $previous = Get-Content -LiteralPath $runtimePath -Raw | ConvertFrom-Json
    $existingTunnel = Get-Process -Id $previous.tunnel_pid -ErrorAction SilentlyContinue
    if ($existingTunnel -and $existingTunnel.ProcessName -eq 'cloudflared' -and $previous.url) {
        Write-Output ('Monitor URL: ' + $previous.url)
        Write-Output ('Access code file: ' + (Join-Path $PSScriptRoot '.monitor-access.json'))
        exit 0
    }
}

$outputLog = Join-Path $PSScriptRoot '.monitor-tunnel.log'
$errorLog = Join-Path $PSScriptRoot '.monitor-tunnel-error.log'
$tunnelProcess = Start-Process -FilePath $tunnel -ArgumentList @('tunnel', '--url', 'http://127.0.0.1:8001', '--protocol', 'http2', '--no-autoupdate') -WindowStyle Hidden -PassThru -RedirectStandardOutput $outputLog -RedirectStandardError $errorLog
$publicUrl = $null
for ($attempt = 0; $attempt -lt 60; $attempt++) {
    $log = (Get-Content -LiteralPath $outputLog -Raw -ErrorAction SilentlyContinue) + (Get-Content -LiteralPath $errorLog -Raw -ErrorAction SilentlyContinue)
    if ($log -match 'https://[a-z0-9-]+\.trycloudflare\.com') { $publicUrl = $Matches[0]; break }
    if ($tunnelProcess.HasExited) { throw 'Internet tunnel exited. Check .monitor-tunnel-error.log.' }
    Start-Sleep -Milliseconds 500
}
if (-not $publicUrl) { throw 'Tunnel URL not ready. Check .monitor-tunnel-error.log.' }
@{url=$publicUrl; tunnel_pid=$tunnelProcess.Id; monitor_pid=$monitorPid; started_at=(Get-Date).ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath $runtimePath -Encoding UTF8
Write-Output ('Monitor URL: ' + $publicUrl)
Write-Output ('Access code file: ' + (Join-Path $PSScriptRoot '.monitor-access.json'))
Write-Output 'Keep the management computer powered on. This temporary URL changes when the tunnel restarts.'
