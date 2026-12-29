# 本机开发：用 Docker 启动 PostgreSQL 16。
# 用法：powershell -ExecutionPolicy Bypass -File .\deploy\dev\postgres-compose.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path))
$compose = Join-Path $root 'deploy\dev\postgres-compose.yml'
$docker = Get-Command docker -ErrorAction SilentlyContinue
if (-not $docker) {
    throw '未找到 docker。请先安装 Docker Desktop，或直接安装 PostgreSQL 16 并手动建库 vistavoice。'
}
& docker compose -f $compose up -d
if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL 容器启动失败' }
Write-Host 'PostgreSQL 已启动：postgresql://vistavoice:vistavoice@127.0.0.1:5432/vistavoice' -ForegroundColor Green
