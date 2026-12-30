$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
foreach ($file in @('.monitor-runtime.json', '.monitor-retry.json')) {
    $path = Join-Path $PSScriptRoot $file
    if (-not (Test-Path -LiteralPath $path)) { continue }
    $settings = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
    foreach ($taskPid in @($settings.tunnel_pid, $settings.pid)) {
        if (-not $taskPid) { continue }
        $process = Get-Process -Id $taskPid -ErrorAction SilentlyContinue
        if ($process -and $process.ProcessName -eq 'cloudflared') { Stop-Process -Id $taskPid }
    }
}
Write-Output 'Internet monitoring tunnels stopped. The local parking application is still running.'
