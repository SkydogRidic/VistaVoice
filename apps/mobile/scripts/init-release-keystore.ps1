# 生成本机 Android release 签名密钥（不提交仓库，请自行安全备份）。
#
# 用法：powershell -ExecutionPolicy Bypass -File apps\mobile\scripts\init-release-keystore.ps1
# 可选：-Password "自定义强密码"；不传则随机生成 24 字节密码并写入 android\keystore.properties。

param(
    [string]$Password = '',
    [string]$Dname = 'CN=VistaVoice, OU=VistaVoice, O=VistaVoice, L=Wuxi, ST=Jiangsu, C=CN',
    [int]$Years = 25
)

$ErrorActionPreference = 'Stop'
$mobileDir = Split-Path -Parent $PSScriptRoot
$androidDir = Join-Path $mobileDir 'android'
$propsPath = Join-Path $androidDir 'keystore.properties'
$keystoreDir = Join-Path $androidDir 'keystore'
$keystorePath = Join-Path $keystoreDir 'vistavoice-release.jks'

if (Test-Path $propsPath) {
    Write-Host "已存在 $propsPath，未覆盖。若要重新生成请先备份并手工删除该文件与 keystore 目录。" -ForegroundColor Yellow
    exit 0
}
$keytool = Get-Command keytool.exe -ErrorAction SilentlyContinue
if (-not $keytool -and $env:JAVA_HOME) {
    $candidate = Join-Path $env:JAVA_HOME 'bin\keytool.exe'
    if (Test-Path $candidate) { $keytool = @{ Source = $candidate } }
}
if (-not $keytool) { Write-Host '找不到 keytool：请安装 JDK 17+ 并设置 JAVA_HOME。' -ForegroundColor Red; exit 1 }
if (-not $Password) {
    $bytes = New-Object byte[] 24
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $Password = ([Convert]::ToBase64String($bytes) -replace '[+/=]', '').Substring(0, 24)
}
New-Item -ItemType Directory -Force -Path $keystoreDir | Out-Null
& $keytool.Source -genkeypair -v -keystore $keystorePath -alias vistavoice -keyalg RSA -keysize 2048 `
    -validity ($Years * 365) -storepass $Password -keypass $Password -dname $Dname
if ($LASTEXITCODE -ne 0) { Write-Host 'keytool 生成密钥失败。' -ForegroundColor Red; exit 1 }
@"
storeFile=keystore/vistavoice-release.jks
storePassword=$Password
keyAlias=vistavoice
keyPassword=$Password
"@ | Set-Content -Path $propsPath -Encoding ASCII
Write-Host '已生成 release 签名密钥：' -ForegroundColor Green
Write-Host "   密钥：$keystorePath"
Write-Host "   配置：$propsPath（包含密码，二者均已 gitignore）"
Write-Host '请立即备份这两个文件；丢失密钥后无法覆盖升级已安装的正式包。' -ForegroundColor Yellow
