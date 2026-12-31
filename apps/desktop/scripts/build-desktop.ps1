# VistaVoice · Windows 管理端（Tauri 2）打包脚本
#
# 用法（在 apps\desktop 目录或任意目录）：
#   powershell -ExecutionPolicy Bypass -File apps\desktop\scripts\build-desktop.ps1            # release NSIS 安装包
#   powershell -ExecutionPolicy Bypass -File apps\desktop\scripts\build-desktop.ps1 -Debug     # debug 安装包
#   -SkipWebBuild 可跳过显式前端构建（Tauri beforeBuildCommand 仍会构建一次，除非已最新）
#
# 前置：Rust stable（cargo）、MSVC Build Tools、WebView2（打包时用 embedBootstrapper，安装包会自动补装）。
# 输出：release\VistaVoice-Admin-<版本>-x64-setup.exe（不提交仓库）。
# 代码签名：准备正式证书后，在 src-tauri\tauri.conf.json 的 bundle.windows 中设置
#   certificateThumbprint / digestAlgorithm / timestampUrl（证书指纹不写入仓库，可用于 CI secret 注入配置覆盖）。

param(
    [switch]$Debug,
    [switch]$SkipWebBuild
)

$ErrorActionPreference = 'Stop'
$desktopDir = Split-Path -Parent $PSScriptRoot
$root = (Resolve-Path (Join-Path $desktopDir '..\..')).Path
$frontendDir = Join-Path $root 'frontend'
$tauriDir = Join-Path $desktopDir 'src-tauri'

function Write-Step([string]$text) { Write-Host "== $text" -ForegroundColor Cyan }
function Fail([string]$message) { Write-Host $message -ForegroundColor Red; exit 1 }

# 部分 Windows 环境的系统 TEMP 不可写（esbuild 会失败），改用项目内目录。
$runtimeTemp = Join-Path $root '.runtime-temp'
New-Item -ItemType Directory -Force -Path $runtimeTemp | Out-Null
$env:TEMP = $runtimeTemp
$env:TMP = $runtimeTemp

if (-not (Get-Command cargo.exe -ErrorAction SilentlyContinue)) {
    $cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
    if (Test-Path (Join-Path $cargoBin 'cargo.exe')) { $env:PATH = "$cargoBin;$env:PATH" }
}
if (-not (Get-Command cargo.exe -ErrorAction SilentlyContinue)) {
    Fail '找不到 cargo：请安装 Rust stable（rustup）并重新打开终端。'
}
$npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $npm) { Fail '找不到 npm.cmd，请把 Node.js 加入 PATH。' }
if (-not (Test-Path (Join-Path $desktopDir 'node_modules\@tauri-apps\cli'))) {
    Fail '缺少 apps\desktop\node_modules：请先在该目录执行 npm install。'
}
if (-not (Test-Path (Join-Path $frontendDir 'node_modules'))) {
    Fail '缺少 frontend\node_modules：请先执行 cd frontend; npm ci。'
}

if (-not $SkipWebBuild) {
    Write-Step '构建 frontend/dist'
    Push-Location $frontendDir
    try {
        & $npm.Source run build
        if ($LASTEXITCODE -ne 0) { Fail '前端构建失败。' }
    } finally { Pop-Location }
}

Write-Step 'tauri build（NSIS 安装包）'
$npx = Get-Command npx.cmd -ErrorAction SilentlyContinue
if (-not $npx) { Fail '找不到 npx.cmd，请把 Node.js 加入 PATH。' }
Push-Location $desktopDir
try {
    $tauriArgs = @('tauri', 'build', '--bundles', 'nsis')
    if ($Debug) { $tauriArgs += @('--debug') }
    & $npx.Source @tauriArgs
    if ($LASTEXITCODE -ne 0) { Fail 'Tauri 构建失败。' }
} finally { Pop-Location }

$config = Get-Content -Raw -Encoding UTF8 (Join-Path $tauriDir 'tauri.conf.json') | ConvertFrom-Json
$version = [string]$config.version
$profileDir = if ($Debug) { 'debug' } else { 'release' }
$bundleDir = Join-Path $tauriDir "target\$profileDir\bundle\nsis"
$installer = Get-ChildItem -Path $bundleDir -Filter "*_${version}_x64-setup.exe" -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $installer) { Fail "构建完成但未找到 NSIS 安装包：$bundleDir" }

$releaseDir = Join-Path $root 'release'
New-Item -ItemType Directory -Force -Path $releaseDir | Out-Null
$suffix = if ($Debug) { 'debug' } else { 'release' }
$target = Join-Path $releaseDir ("VistaVoice-Admin-{0}-{1}-x64-setup.exe" -f $version, $suffix)
Copy-Item -Force $installer.FullName $target
$sizeMb = [Math]::Round((Get-Item $target).Length / 1MB, 2)
Write-Host ''
Write-Host "安装包已生成：$target" -ForegroundColor Green
Write-Host "版本 $version · $suffix · $sizeMb MB"
Write-Host '安装说明：双击并在 UAC 提示中允许管理员提权（安装到 Program Files，按机器安装）；首次运行若缺 WebView2 由安装包引导安装。' -ForegroundColor DarkGray
exit 0
