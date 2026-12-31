# VistaVoice · Android APK 构建脚本
#
# 用法：
#   powershell -ExecutionPolicy Bypass -File apps\mobile\scripts\build-android.ps1            # debug（允许局域网 HTTP）
#   powershell -ExecutionPolicy Bypass -File apps\mobile\scripts\build-android.ps1 -Mode release  # release（要求 HTTPS）
#   -SkipWebBuild / -SkipSync 可跳过前端构建或 cap sync（只重新打包原生工程时用）
#
# 前置：JDK 17+、Android SDK（platforms;android-37 / build-tools）、frontend 与 apps/mobile 已 npm install。
# 正式包签名：先运行 scripts\init-release-keystore.ps1 在本机生成 android\keystore\ 与 keystore.properties
# （两者已 gitignore，不提交仓库；请自行备份密钥，丢失后无法升级已安装的正式包）。

param(
    [ValidateSet('debug', 'release')]
    [string]$Mode = 'debug',
    [switch]$SkipWebBuild,
    [switch]$SkipSync
)

$ErrorActionPreference = 'Stop'
$mobileDir = Split-Path -Parent $PSScriptRoot
$root = (Resolve-Path (Join-Path $mobileDir '..\..')).Path
$frontendDir = Join-Path $root 'frontend'
$androidDir = Join-Path $mobileDir 'android'
# 部分 Windows 环境的系统 TEMP 不可写（esbuild 临时文件会失败），统一改用项目内目录。
$runtimeTemp = Join-Path $root '.runtime-temp'
New-Item -ItemType Directory -Force -Path $runtimeTemp | Out-Null
$env:TEMP = $runtimeTemp
$env:TMP = $runtimeTemp

function Write-Step([string]$text) { Write-Host "== $text" -ForegroundColor Cyan }
function Fail([string]$message) { Write-Host $message -ForegroundColor Red; exit 1 }

# ---------- 1. 环境变量 ----------
if (-not $env:ANDROID_HOME -and -not $env:ANDROID_SDK_ROOT) {
    $sdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
    if (Test-Path $sdk) {
        $env:ANDROID_HOME = $sdk
        $env:ANDROID_SDK_ROOT = $sdk
    }
}
$sdkRoot = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { $env:ANDROID_SDK_ROOT }
if (-not $sdkRoot -or -not (Test-Path $sdkRoot)) {
    Fail '找不到 Android SDK：请设置 ANDROID_HOME（包含 platforms 与 build-tools）。'
}
$env:ANDROID_HOME = $sdkRoot
$env:ANDROID_SDK_ROOT = $sdkRoot
if (-not $env:JAVA_HOME) {
    $java = Get-Command java.exe -ErrorAction SilentlyContinue
    if ($java) { $env:JAVA_HOME = Split-Path -Parent (Split-Path -Parent $java.Source) }
}
if (-not $env:JAVA_HOME -or -not (Test-Path (Join-Path $env:JAVA_HOME 'bin\java.exe'))) {
    Fail '找不到 JDK：请安装 JDK 17+ 并设置 JAVA_HOME。'
}
Write-Host "   Android SDK : $sdkRoot"
Write-Host "   JAVA_HOME   : $env:JAVA_HOME"

$npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $npm) { Fail '找不到 npm.cmd，请把 Node.js 加入 PATH。' }
$npx = Get-Command npx.cmd -ErrorAction SilentlyContinue
if (-not $npx) { Fail '找不到 npx.cmd，请把 Node.js 加入 PATH。' }
if (-not (Test-Path (Join-Path $mobileDir 'node_modules\@capacitor\cli'))) {
    Fail '缺少 apps\mobile\node_modules：请先在该目录执行 npm install。'
}

# ---------- 2. 构建前端并同步 Capacitor 工程 ----------
if (-not $SkipWebBuild) {
    Write-Step '构建 frontend/dist'
    Push-Location $frontendDir
    try {
        & $npm.Source run build
        if ($LASTEXITCODE -ne 0) { Fail '前端构建失败。' }
    } finally { Pop-Location }
}
if (-not $SkipSync) {
    Write-Step 'cap sync android（拷贝前端产物与 Capacitor 配置）'
    Push-Location $mobileDir
    try {
        & $npx.Source cap sync android
        if ($LASTEXITCODE -ne 0) { Fail 'cap sync 失败。' }
    } finally { Pop-Location }
}

# ---------- 3. Gradle 打包 ----------
$task = if ($Mode -eq 'debug') { 'assembleDebug' } else { 'assembleRelease' }
Write-Step "gradlew $task"
Push-Location $androidDir
try {
    & (Join-Path $androidDir 'gradlew.bat') $task --no-daemon
    if ($LASTEXITCODE -ne 0) { Fail "Gradle 构建失败（$task）。" }
} finally { Pop-Location }

$gradleText = Get-Content -Raw -Encoding UTF8 (Join-Path $androidDir 'app\build.gradle')
$version = if ($gradleText -match 'versionName\s+"([^"]+)"') { $Matches[1] } else { '0.0.0' }
if ($Mode -eq 'debug') {
    $apk = Join-Path $androidDir 'app\build\outputs\apk\debug\app-debug.apk'
    $suffix = 'debug'
} elseif (Test-Path (Join-Path $androidDir 'keystore.properties')) {
    $apk = Join-Path $androidDir 'app\build\outputs\apk\release\app-release.apk'
    $suffix = 'release'
} else {
    $apk = Join-Path $androidDir 'app\build\outputs\apk\release\app-release-unsigned.apk'
    $suffix = 'release-unsigned'
    Write-Host '   [!!] 未找到 android\keystore.properties，当前 release 包未签名；可先运行 scripts\init-release-keystore.ps1。' -ForegroundColor Yellow
}
if (-not (Test-Path $apk)) { Fail "构建完成但未找到 APK：$apk" }

$releaseDir = Join-Path $root 'release'
New-Item -ItemType Directory -Force -Path $releaseDir | Out-Null
$target = Join-Path $releaseDir ("VistaVoice-{0}-{1}.apk" -f $version, $suffix)
Copy-Item -Force $apk $target
$sizeMb = [Math]::Round((Get-Item $target).Length / 1MB, 2)
Write-Host ''
Write-Host "APK 已生成：$target" -ForegroundColor Green
Write-Host "版本 $version · $suffix · $sizeMb MB"
Write-Host '校验：aapt2 dump badging <apk> | findstr /R "package: uses-permission"' -ForegroundColor DarkGray
Write-Host '说明：debug 允许局域网 HTTP；release 禁止明文 HTTP，服务器地址必须为 https://。' -ForegroundColor DarkGray
exit 0
