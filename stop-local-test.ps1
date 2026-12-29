# VistaVoice · 停止 start-local-test.ps1 启动的服务

$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$stateFile = Join-Path $root '.local-test-state.json'
$python = Join-Path $root '.venv\Scripts\python.exe'
$backendDir = Join-Path $root 'backend'

if (-not (Test-Path $stateFile)) {
    Write-Host '没有找到 .local-test-state.json：没有由 start-local-test.ps1 启动且仍在记录的进程。' -ForegroundColor Yellow
    Write-Host '如果它们还在运行，也可以分别关闭后端窗口和前端窗口。' -ForegroundColor DarkGray
    exit 0
}

try {
    $state = Get-Content $stateFile -Raw -Encoding UTF8 | ConvertFrom-Json
} catch {
    Write-Host "状态文件损坏：$stateFile，无法确认要停止哪些进程。" -ForegroundColor Yellow
    exit 1
}

function Stop-Tree([int]$pidValue, [string]$label) {
    if (-not $pidValue) { return }
    $proc = Get-Process -Id $pidValue -ErrorAction SilentlyContinue
    if (-not $proc) {
        Write-Host "   $label 进程（$pidValue）已不在运行" -ForegroundColor DarkGray
        return
    }
    & taskkill /PID $pidValue /T /F | Out-Null
    Write-Host "   已停止 $label（$pidValue）" -ForegroundColor Green
}

foreach ($item in @($state.startedByUs)) {
    switch ($item) {
        'backend'  { Stop-Tree ([int]$state.backendPid) '后端' }
        'frontend' { Stop-Tree ([int]$state.frontendPid) '前端' }
        'tts' {
            if (Test-Path $python) {
                Push-Location $backendDir
                try {
                    & $python -m app.services.local_tts_launcher stop 2>$null | Out-Null
                    Write-Host '   已请求停止本机 F5-TTS worker' -ForegroundColor Green
                } finally {
                    Pop-Location
                }
            }
        }
    }
}

Remove-Item -LiteralPath $stateFile -Force -ErrorAction SilentlyContinue
Write-Host '本机测试环境已停止。' -ForegroundColor Green
