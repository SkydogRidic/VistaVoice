# VistaVoice · 停止演示环境
# 只停止 start-demo.ps1 启动的进程；你手动起的服务不会被误杀。

$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$stateFile = Join-Path $root '.demo-state.json'

$started = @()
if (Test-Path $stateFile) {
    $state = Get-Content $stateFile -Raw | ConvertFrom-Json
    if ($state.startedByUs) { $started = @($state.startedByUs) }
} else {
    Write-Host '没有找到 .demo-state.json：开始按端口查找本项目残留进程。' -ForegroundColor Yellow
}

foreach ($item in $started) {
    $pidValue = $null
    if ($item -eq 'backend') { $pidValue = $state.backendPid }
    elseif ($item -eq 'frontend') { $pidValue = $state.frontendPid }
    if (-not $pidValue) { continue }
    $proc = Get-Process -Id $pidValue -ErrorAction SilentlyContinue
    if (-not $proc) {
        Write-Host "   $item 进程（$pidValue）已不在运行" -ForegroundColor DarkGray
        continue
    }
    & taskkill /PID $pidValue /T /F | Out-Null
    Write-Host "   已停止 $item（$pidValue）" -ForegroundColor Green
}

# 状态文件丢失 / 手动启动过一半时仍可收尾：只处理命令行能确认属于本项目的进程。
function Stop-StrayProjectService([int]$Port, [string]$Pattern, [string]$Label) {
    $conn = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $conn) { return }
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($conn.OwningProcess)" -ErrorAction SilentlyContinue
    if ($proc -and $proc.CommandLine -and ($proc.CommandLine -like $Pattern)) {
        & taskkill /PID $conn.OwningProcess /T /F | Out-Null
        Write-Host "   已清理残留 $Label（$($conn.OwningProcess)）" -ForegroundColor Green
    } else {
        Write-Host "   端口 $Port 被其他程序占用，未处理（$($conn.OwningProcess)）" -ForegroundColor Yellow
    }
}
Stop-StrayProjectService 8765 '*uvicorn*app.main:app*' 'backend'
Stop-StrayProjectService 5174 "*$root\frontend*" 'frontend'

# 后端被强制结束时不会执行 lifespan 的 finally，这里按本机 worker 的 pidfile 收尾。
$venvPython = Join-Path $root '.venv\Scripts\python.exe'
if (Test-Path $venvPython) {
    Push-Location (Join-Path $root 'backend')
    try {
        & $venvPython -m app.services.local_tts_launcher stop
    } catch {
        Write-Host '   本机开源声音引擎未在运行' -ForegroundColor DarkGray
    } finally {
        Pop-Location
    }
} else {
    Write-Host '   未找到后端虚拟环境，跳过本机开源声音引擎收尾' -ForegroundColor DarkGray
}

# pidfile 丢失或 worker 不是由 launcher 启动时，再按端口 + 命令行兜底。
Stop-StrayProjectService 8770 '*local_tts_server.py*' 'localtts'

Remove-Item $stateFile -Force -ErrorAction SilentlyContinue
Write-Host '演示环境已停止。' -ForegroundColor Green
