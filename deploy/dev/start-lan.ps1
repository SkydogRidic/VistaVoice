# VistaVoice · 本机/局域网一键启动（Windows 服务器 + 手机/管理端连接）
#
# 用法：
#   powershell -ExecutionPolicy Bypass -File deploy\dev\start-lan.ps1
#   powershell -ExecutionPolicy Bypass -File deploy\dev\start-lan.ps1 -WithTts      # 同时启动本机 F5-TTS worker
#   powershell -ExecutionPolicy Bypass -File deploy\dev\start-lan.ps1 -WithPostgres # 先用 Docker 启动 PostgreSQL 并改用 PG
#   powershell -ExecutionPolicy Bypass -File deploy\dev\start-lan.ps1 -Stop
#
# 说明：API 监听 0.0.0.0:8765（局域网可达），前端开发服务监听 0.0.0.0:5174；
# 自动把 VV_PUBLIC_BASE_URL 设为 http://<局域网IP>:8765（若未手动设置），并打印手机 APP 可填写的服务器地址。
# 生产/云服务器部署见 deploy/prod（Docker Compose + 可选 HTTPS）。

param(
    [switch]$WithTts,
    [switch]$WithPostgres,
    [switch]$NoBrowser,
    [switch]$Stop
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$localTest = Join-Path $root 'start-local-test.ps1'

if ($Stop) {
    & $localTest -Stop
    exit $LASTEXITCODE
}

if ($WithPostgres) {
    if (-not $env:VV_DATABASE_URL) {
        $env:VV_DATABASE_URL = 'postgresql://vistavoice:vistavoice@127.0.0.1:5432/vistavoice'
    }
    & (Join-Path $PSScriptRoot 'postgres-compose.ps1')
    if ($LASTEXITCODE -ne 0) { Write-Host 'PostgreSQL 启动失败，已中止。' -ForegroundColor Red; exit 1 }
    Write-Host '已切换到 PostgreSQL（VV_DATABASE_URL 指向本机 Docker PostgreSQL）。' -ForegroundColor Cyan
}

if (-not $env:VV_PUBLIC_BASE_URL) {
    $allIps = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.IPAddress -notlike '0.*' } |
        Sort-Object InterfaceIndex, IPAddress -Unique)
    $preferred = @($allIps | Where-Object {
        $_.InterfaceAlias -notmatch 'vEthernet|VMware|EasyN2N|WSL|VirtualBox|Hyper-V|Tailscale|Loopback|Bluetooth'
    })
    if ($preferred.Count -eq 0) { $preferred = $allIps }
    if ($preferred.Count -gt 0) {
        $env:VV_PUBLIC_BASE_URL = "http://$($preferred[0].IPAddress):8765"
        Write-Host "VV_PUBLIC_BASE_URL = $env:VV_PUBLIC_BASE_URL" -ForegroundColor Cyan
    } else {
        Write-Host '未找到局域网 IPv4 地址：本次仅本机 127.0.0.1 可用。' -ForegroundColor Yellow
    }
}

& $localTest -WithTts:$WithTts -NoBrowser:$NoBrowser
exit $LASTEXITCODE
