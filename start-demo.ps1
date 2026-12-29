# VistaVoice · 一键启动演示环境
# 用法：  powershell -ExecutionPolicy Bypass -File .\start-demo.ps1
#         powershell -ExecutionPolicy Bypass -File .\start-demo.ps1 -NoBrowser
# 停止：  powershell -ExecutionPolicy Bypass -File .\stop-demo.ps1

param(
    [switch]$NoBrowser,
    [switch]$SkipPreflight
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$backendDir = Join-Path $root 'backend'
$frontendDir = Join-Path $root 'frontend'
$python = Join-Path $root '.venv\Scripts\python.exe'
$stateFile = Join-Path $root '.demo-state.json'
$BACKEND_HOST = if ($env:VV_HOST) { $env:VV_HOST } else { '0.0.0.0' }
$BACKEND_PORT = if ($env:VV_PORT) { [int]$env:VV_PORT } else { 8765 }
$FRONTEND_PORT = 5174
$TTS_PORT = 8770

# 某些受限会话 / 精简 Windows 环境里用户的 %TEMP% 对子进程不可写。把本次启动的
# Python（含 FastAPI 上传临时文件）和 npm 子进程的临时目录放到工作区内的固定目录，
# 不修改系统环境，也避免上传录音时 SpooledTemporaryFile 找不到可用目录。
$runtimeTemp = Join-Path $root '.runtime-temp'
New-Item -ItemType Directory -Force -Path $runtimeTemp | Out-Null
$env:TEMP = $runtimeTemp
$env:TMP = $runtimeTemp

function Write-Step($text) { Write-Host "== $text" -ForegroundColor Cyan }
function Write-Ok($text) { Write-Host "   [OK] $text" -ForegroundColor Green }
function Write-Warn2($text) { Write-Host "   [!!] $text" -ForegroundColor Yellow }

function Test-Listening([int]$port) {
    $conns = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue
    return [bool]$conns
}

function Wait-Http([string]$url, [int]$timeoutSec) {
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        try {
            $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 3
            if ($r.StatusCode -ge 200 -and $r.StatusCode -lt 500) { return $true }
        } catch {
            if ($_.Exception.Response -and $_.Exception.Response.StatusCode.value__ -lt 500) { return $true }
        }
        Start-Sleep -Milliseconds 800
        Write-Host '.' -NoNewline
    }
    Write-Host ''
    return $false
}

# ---------- 0. 环境自检 ----------
Write-Step '0/4 检查目录与解释器'
foreach ($p in @($backendDir, $frontendDir)) {
    if (-not (Test-Path $p)) { throw "缺少目录：$p" }
}
if (-not (Test-Path $python)) { throw "缺少后端虚拟环境：$python（先按 README 建 venv 并装 requirements.txt）" }
Write-Ok "后端目录 $backendDir"
Write-Ok "前端目录 $frontendDir"
Write-Ok "Python $python"

$state = @{ startedByUs = @(); backendPid = $null; frontendPid = $null }

# ---------- 1. 后端 ----------
Write-Step "1/4 后端 API（:$BACKEND_PORT）"
if (Test-Listening $BACKEND_PORT) {
    Write-Warn2 "端口 $BACKEND_PORT 已在监听，复用现有进程（不会重复启动）"
} else {
    $db = Join-Path $backendDir 'data\xiaojuan.db'
    if (-not $env:VV_DATABASE_URL -and -not (Test-Path $db)) {
        Write-Warn2 '未找到 data\xiaojuan.db，首次运行需要导入示范景区资料（约 1-2 分钟）'
        Push-Location $backendDir
        try { & $python 'scripts\seed.py' } finally { Pop-Location }
    }
    $proc = Start-Process -FilePath $python `
        -ArgumentList @('-m', 'uvicorn', 'app.main:app', '--host', $BACKEND_HOST, '--port', "$BACKEND_PORT") `
        -WorkingDirectory $backendDir -WindowStyle Minimized -PassThru
    $state.backendPid = $proc.Id
    $state.startedByUs += 'backend'
    Write-Host '   等待 /health ' -NoNewline
    if (-not (Wait-Http "http://127.0.0.1:$BACKEND_PORT/health" 90)) {
        Write-Warn2 '后端 90 秒内没起来，看后端窗口的报错'
    } else { Write-Host ''; Write-Ok '后端已就绪' }
}

if (-not $SkipPreflight) {
    Write-Step '   大模型状态'
    Push-Location $backendDir
    try {
        & $python 'scripts\check_llm.py' '--status' 2>&1 | ForEach-Object { Write-Host "   $_" }
    } catch {
        Write-Warn2 "check_llm 执行失败：$($_.Exception.Message)"
    } finally { Pop-Location }
}

# ---------- 1.5 本机开源声音引擎（F5-TTS v1 Base，Windows 原生进程） ----------
Write-Step "1.5/4 本机开源声音引擎（:$TTS_PORT）"
Push-Location $backendDir
try {
    if (Test-Listening $TTS_PORT) {
        Write-Warn2 "端口 $TTS_PORT 已在监听，复用现有本机声音引擎"
    } else {
        # 启停逻辑统一在 local_tts_launcher：用根目录 .venv-f5 启动独立 worker 进程。
        & $python -m app.services.local_tts_launcher start
        $ttsStartCode = $LASTEXITCODE
        if ($ttsStartCode -ne 0) {
            Write-Warn2 '本机开源声音引擎未启动；按 README「本机 F5-TTS worker（Windows 原生）」配置 .venv-f5'
        } else {
            Write-Host '   等待 F5-TTS 加载 ' -NoNewline
            $deadline = (Get-Date).AddSeconds(180)
            $ttsReady = $false
            while ((Get-Date) -lt $deadline) {
                try {
                    $health = Invoke-RestMethod -Uri "http://127.0.0.1:$TTS_PORT/health" -TimeoutSec 2
                    if ($health.loaded) { $ttsReady = $true; break }
                } catch { }
                Start-Sleep -Milliseconds 800
                Write-Host '.' -NoNewline
            }
            Write-Host ''
            if ($ttsReady) {
                Write-Ok '本机开源声音引擎已就绪'
            } else {
                Write-Warn2 '本机开源声音引擎暂时没加载好；稍后到后台「声音库」刷新状态'
                Write-Host '   查看日志：backend\data\local-tts\worker.log' -ForegroundColor DarkGray
            }
        }
    }
} finally {
    Pop-Location
}

# ---------- 2. 前端 ----------
Write-Step "2/4 前端 H5（:$FRONTEND_PORT）"
if (Test-Listening $FRONTEND_PORT) {
    Write-Warn2 "端口 $FRONTEND_PORT 已在监听，复用现有进程"
} else {
    $npm = (Get-Command npm.cmd -ErrorAction SilentlyContinue)
    if (-not $npm) { throw '找不到 npm.cmd，请把 Node.js 加进 PATH' }
    $proc = Start-Process -FilePath $npm.Source -ArgumentList @('run', 'dev') `
        -WorkingDirectory $frontendDir -WindowStyle Minimized -PassThru
    $state.frontendPid = $proc.Id
    $state.startedByUs += 'frontend'
    Write-Host '   等待页面 ' -NoNewline
    if (-not (Wait-Http "http://127.0.0.1:$FRONTEND_PORT/" 120)) {
        Write-Warn2 '前端 120 秒内没起来，看前端窗口的报错'
    } else { Write-Host ''; Write-Ok '前端已就绪' }
}

$state | ConvertTo-Json | Set-Content -Path $stateFile -Encoding UTF8

# ---------- 3. 演示入口 ----------
$F = "http://127.0.0.1:$FRONTEND_PORT"
$B = "http://127.0.0.1:$BACKEND_PORT"
$lanIp = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.IPAddress -notlike '0.*' } |
    Select-Object -First 1 -ExpandProperty IPAddress)
if (-not $lanIp) { $lanIp = '127.0.0.1' }
$LAN = "http://${lanIp}:$BACKEND_PORT"
Write-Host ''
Write-Host '============================================================' -ForegroundColor DarkGray
Write-Host '  VistaVoice · 演示环境已就绪' -ForegroundColor White
Write-Host '============================================================' -ForegroundColor DarkGray
Write-Host ("  入口选择页      {0}/" -f $F) -ForegroundColor Green
Write-Host ("  游客端 欢迎页   {0}/visitor/welcome" -f $F) -ForegroundColor Green
Write-Host ("  游客端 对话     {0}/visitor/chat" -f $F)
Write-Host ("  游客端 路线     {0}/visitor/route" -f $F)
Write-Host ("  游客端 定位     {0}/visitor/locate" -f $F)
Write-Host ("  管理后台        {0}/admin/login   账号 admin / admin" -f $F)
Write-Host ("  接口文档        {0}/docs" -f $B)
Write-Host ("  APP 服务器地址  {0}   （手机与电脑需在同一局域网）" -f $LAN) -ForegroundColor Green
Write-Host ("  管理端/游客端桌面壳：在 APP 内「服务器设置」填这个地址并检查连通性") -ForegroundColor DarkGray
Write-Host '------------------------------------------------------------' -ForegroundColor DarkGray
Write-Host '  提示：' -ForegroundColor DarkGray
Write-Host '   · 对话页若回答像原文摘录，说明还没配大模型密钥（去后台「模型设置」填）' -ForegroundColor DarkGray
Write-Host '   · 停止：双击根目录的 stop-demo.bat（或运行 stop-demo.ps1）' -ForegroundColor DarkGray
Write-Host '   · PostgreSQL：先运行 deploy\dev\postgres-compose.ps1（或 docker compose -f deploy/dev/postgres-compose.yml up -d），' -ForegroundColor DarkGray
Write-Host '     再设置 VV_DATABASE_URL；首次迁移用 backend\scripts\migrate_sqlite_to_pg.py' -ForegroundColor DarkGray
Write-Host '============================================================' -ForegroundColor DarkGray

if (-not $NoBrowser) {
    Start-Process "$F/" | Out-Null
}
