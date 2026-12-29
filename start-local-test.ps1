# VistaVoice · 本机游客端 + 管理端测试启动脚本
#
# 用法：
#   powershell -ExecutionPolicy Bypass -File .\start-local-test.ps1
#   powershell -ExecutionPolicy Bypass -File .\start-local-test.ps1 -WithTts   # 同时启动本机 F5 worker
#   powershell -ExecutionPolicy Bypass -File .\start-local-test.ps1 -Stop      # 停止本脚本启动的服务
#
# 只能使用现有的 backend/config.yaml、backend/.env 与 VV_* 环境变量决定数据库/模型配置。
# 默认复用 backend/data/xiaojuan.db；若配置了 PostgreSQL 则自动使用 PostgreSQL。

param(
    [switch]$NoBrowser,
    [switch]$WithTts,
    [switch]$Stop
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$backendDir = Join-Path $root 'backend'
$frontendDir = Join-Path $root 'frontend'
$python = Join-Path $root '.venv\Scripts\python.exe'
$stateFile = Join-Path $root '.local-test-state.json'
$BackendPort = 8765
$FrontendPort = 5174
$TtsPort = 8770

if ($Stop) {
    & (Join-Path $root 'stop-local-test.ps1')
    exit $LASTEXITCODE
}

function Write-Step($text) { Write-Host "== $text" -ForegroundColor Cyan }
function Write-Ok($text) { Write-Host "   [OK] $text" -ForegroundColor Green }
function Write-Warn2($text) { Write-Host "   [!!] $text" -ForegroundColor Yellow }

function Test-Listening([int]$port) {
    return [bool](Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)
}

function Wait-Http([string]$url, [int]$timeoutSec) {
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        try {
            $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 3
            if ($r.StatusCode -ge 200 -and $r.StatusCode -lt 500) { return $true }
        } catch { }
        Start-Sleep -Milliseconds 800
    }
    return $false
}

function Show-LogTail([string]$path, [int]$lines = 24) {
    if (Test-Path $path) {
        Write-Host "--- $path" -ForegroundColor DarkGray
        Get-Content $path -Tail $lines -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "   $_" }
    }
}

function Save-State {
    $state | ConvertTo-Json -Depth 5 | Set-Content -Path $stateFile -Encoding UTF8
}

function Fail-Start([string]$message) {
    Write-Host $message -ForegroundColor Red
    if ($state.startedByUs.Count -gt 0) {
        Write-Warn2 '已停止本次启动的进程，正在清理。'
        & (Join-Path $root 'stop-local-test.ps1')
    }
    exit 1
}

$runtimeTemp = Join-Path $root '.runtime-temp'
New-Item -ItemType Directory -Force -Path $runtimeTemp | Out-Null
$env:TEMP = $runtimeTemp
$env:TMP = $runtimeTemp

$state = @{
    startedByUs = @()
    backendPid = $null
    frontendPid = $null
    withTts = $false
    startedAt = (Get-Date).ToString('s')
    backendPort = $BackendPort
    frontendPort = $FrontendPort
}

# ---------- 0. 环境检查 ----------
Write-Step '检查本机运行环境'
if (-not (Test-Path $python)) {
    Fail-Start "缺少后端虚拟环境：$python（请先按 README 创建 .venv 并安装 backend\requirements.txt）"
}
& $python -c 'import uvicorn, fastapi, yaml' 2>$null
if ($LASTEXITCODE -ne 0) {
    Fail-Start '后端虚拟环境缺少依赖，请运行：.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt'
}
$npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $npm) { Fail-Start '找不到 npm.cmd，请把 Node.js 加入 PATH。' }
if (-not (Test-Path (Join-Path $frontendDir 'node_modules'))) {
    Fail-Start '缺少 frontend\node_modules，请先运行：cd frontend; npm ci'
}
Write-Ok "Python $python"
Write-Ok "npm $($npm.Source)"

# SQLite 旧库不存在且没有 PostgreSQL 配置时，先导入演示资料。
$hasPostgres = [bool]($env:VV_DATABASE_URL -or $env:XJ_DATABASE_URL)
$envFile = Join-Path $backendDir '.env'
if (-not $hasPostgres -and (Test-Path $envFile)) {
    $envText = Get-Content $envFile -Raw -ErrorAction SilentlyContinue
    if ($envText -match '(?m)^\s*(VV|XJ)_DATABASE_URL\s*=\s*postgres') { $hasPostgres = $true }
}
if (-not $hasPostgres -and -not (Test-Path (Join-Path $backendDir 'data\xiaojuan.db'))) {
    Write-Step '首次运行：导入演示景区资料（约 1–2 分钟）'
    Push-Location $backendDir
    try {
        & $python 'scripts\seed.py'
        if ($LASTEXITCODE -ne 0) { Fail-Start '演示资料导入失败，请查看上方输出。' }
    } finally {
        Pop-Location
    }
}

# ---------- 1. 后端 ----------
Write-Step "启动后端 API（端口 $BackendPort）"
if (Test-Listening $BackendPort) {
    try {
        $health = Invoke-RestMethod -Uri "http://127.0.0.1:$BackendPort/health" -TimeoutSec 5 -ErrorAction Stop
    } catch {
        Fail-Start "端口 $BackendPort 已被其他程序占用，且不是 VistaVoice 健康接口。请先停止占用程序。"
    }
    if (-not $health.ok -or -not ($health.service -like '*VistaVoice*')) {
        Fail-Start "端口 $BackendPort 已被其他服务占用（$($health.service)）。请先停止它。"
    }
    Write-Warn2 "复用已在运行的 VistaVoice 后端（$($health.database)）"
} else {
    $backendOut = Join-Path $runtimeTemp 'local-test-backend.out.log'
    $backendErr = Join-Path $runtimeTemp 'local-test-backend.err.log'
    Set-Content -Path $backendOut -Value '' -Encoding UTF8
    Set-Content -Path $backendErr -Value '' -Encoding UTF8
    $backendProc = Start-Process -FilePath $python `
        -ArgumentList @('-m', 'uvicorn', 'app.main:app', '--host', '0.0.0.0', '--port', "$BackendPort") `
        -WorkingDirectory $backendDir -WindowStyle Minimized -PassThru `
        -RedirectStandardOutput $backendOut -RedirectStandardError $backendErr
    $state.backendPid = $backendProc.Id
    $state.startedByUs += 'backend'
    Save-State
    Write-Host '   等待 /health ' -NoNewline
    if (-not (Wait-Http "http://127.0.0.1:$BackendPort/health" 90)) {
        Write-Host ''
        Show-LogTail $backendOut
        Show-LogTail $backendErr
        Fail-Start '后端 90 秒内没有启动，请查看上面的日志（或 .runtime-temp\local-test-backend.*.log）。'
    }
    Write-Host ''
    Write-Ok '后端已就绪'
}

# ---------- 2. 前端（游客端 + 管理端）----------
Write-Step "启动前端开发服务器（端口 $FrontendPort）"
if (Test-Listening $FrontendPort) {
    if (-not (Wait-Http "http://127.0.0.1:$FrontendPort/" 5)) {
        Fail-Start "端口 $FrontendPort 已被其他程序占用，且无法访问该前端。请先停止占用程序。"
    }
    Write-Warn2 "复用已在运行的前端服务"
} else {
    $frontendOut = Join-Path $runtimeTemp 'local-test-frontend.out.log'
    $frontendErr = Join-Path $runtimeTemp 'local-test-frontend.err.log'
    Set-Content -Path $frontendOut -Value '' -Encoding UTF8
    Set-Content -Path $frontendErr -Value '' -Encoding UTF8
    $frontendProc = Start-Process -FilePath $npm.Source -ArgumentList @('run', 'dev') `
        -WorkingDirectory $frontendDir -WindowStyle Minimized -PassThru `
        -RedirectStandardOutput $frontendOut -RedirectStandardError $frontendErr
    $state.frontendPid = $frontendProc.Id
    $state.startedByUs += 'frontend'
    Save-State
    Write-Host '   等待前端页面 ' -NoNewline
    if (-not (Wait-Http "http://127.0.0.1:$FrontendPort/" 120)) {
        Write-Host ''
        Show-LogTail $frontendOut
        Show-LogTail $frontendErr
        Fail-Start '前端 120 秒内没有启动，请查看 .runtime-temp\local-test-frontend.*.log。'
    }
    Write-Host ''
    Write-Ok '前端已就绪'
}

# ---------- 2.5 可选：本机 F5-TTS ----------
if ($WithTts) {
    Write-Step "启动本机 F5-TTS worker（端口 $TtsPort）"
    if (Test-Listening $TtsPort) {
        Write-Warn2 '端口 8770 已有服务，复用现有本机声音服务'
    } else {
        Push-Location $backendDir
        try {
            & $python -m app.services.local_tts_launcher start
            if ($LASTEXITCODE -eq 0) {
                $state.withTts = $true
                $state.startedByUs += 'tts'
                Save-State
                Write-Ok '已请求启动本机 F5-TTS（首次加载较慢，查看 backend\data\local-tts\worker.log）'
            } else {
                Write-Warn2 '本机 F5-TTS 未启动；文字问答和游客端管理端仍可测试'
            }
        } catch {
            Write-Warn2 "本机 F5-TTS 启动失败：$($_.Exception.Message)"
        } finally {
            Pop-Location
        }
    }
}

# ---------- 3. 打印地址与状态 ----------
$health = $null
try { $health = Invoke-RestMethod -Uri "http://127.0.0.1:$BackendPort/health" -TimeoutSec 5 } catch { }
$allIps = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.IPAddress -notlike '0.*' } |
    Sort-Object InterfaceIndex, IPAddress -Unique)
$preferredIps = @($allIps | Where-Object {
    $_.InterfaceAlias -notmatch 'vEthernet|VMware|EasyN2N|WSL|VirtualBox|Hyper-V|Tailscale|Loopback|Bluetooth'
})
if ($preferredIps.Count -eq 0) { $preferredIps = $allIps }
$F = "http://127.0.0.1:$FrontendPort"
$B = "http://127.0.0.1:$BackendPort"

Write-Host ''
Write-Host '============================================================' -ForegroundColor DarkGray
Write-Host '  VistaVoice · 本机测试环境已就绪' -ForegroundColor White
Write-Host '============================================================' -ForegroundColor DarkGray
Write-Host ("  入口选择        {0}/" -f $F) -ForegroundColor Green
Write-Host ("  游客端          {0}/visitor/welcome" -f $F) -ForegroundColor Green
Write-Host ("  管理端登录      {0}/admin/login   默认账号 admin / admin（若你改过密码以实际为准）" -f $F) -ForegroundColor Green
Write-Host ("  接口文档        {0}/docs" -f $B)
if ($health) {
    Write-Host ("  运行状态        API {0} · 数据库 {1} · LLM {2}" -f $health.version, $health.database, $(if ($health.llm.configured) { '已配置' } else { '未配置（抽取式回答）' }))
}
if ($preferredIps.Count -gt 0) {
    Write-Host ''
    Write-Host '  局域网地址（手机/其他设备连接用）：' -ForegroundColor Cyan
    foreach ($item in $preferredIps) {
        Write-Host ("    {0,-18} http://{1}:{2}" -f $item.InterfaceAlias, $item.IPAddress, $BackendPort) -ForegroundColor Green
    }
    Write-Host '    Android APP 的「服务器地址」填上面的局域网地址；手机和电脑需在同一局域网。'
    Write-Host '    若手机无法访问，请在 Windows 防火墙放行 TCP 8765（仅允许本地子网）。'
} else {
    Write-Warn2 '没有找到可用的局域网 IPv4 地址；仅能使用 127.0.0.1 本机访问。'
}
Write-Host ''
Write-Host '  日志：.runtime-temp\local-test-backend.*.log / local-test-frontend.*.log' -ForegroundColor DarkGray
Write-Host '  停止：start-local-test.bat -Stop  或  powershell -ExecutionPolicy Bypass -File .\start-local-test.ps1 -Stop' -ForegroundColor DarkGray
if ($WithTts) { Write-Host '  本机 F5-TTS worker 日志：backend\data\local-tts\worker.log' -ForegroundColor DarkGray }
Write-Host '============================================================' -ForegroundColor DarkGray

if (-not $NoBrowser) {
    Start-Process "$F/" | Out-Null
}
