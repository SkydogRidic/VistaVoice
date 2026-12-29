@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title VistaVoice AI Guide - Download Live2D Models
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0download-avatar-models.ps1" %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" (
  echo.
  echo [DOWNLOAD FAILED] Exit code %RC%.
  pause
  exit /b %RC%
)
if not defined XJ_LAUNCHER_NO_PAUSE pause
exit /b 0
