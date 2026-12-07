@echo off
chcp 65001 >nul
cd /d "%~dp0\.."
echo ====================================================================
echo   Pose Studio · 缺图队列一键低频采集与自动推送（进水管 B）
echo   用法：
echo     scripts\collect_for_missing.bat                  (直拉服务缺图队列，默认小红书)
echo     scripts\collect_for_missing.bat dy               (采集抖音)
echo     scripts\collect_for_missing.bat xhs keywords.json (使用导出的关键词文件)
echo ====================================================================

set PLATFORM=%~1
if "%PLATFORM%"=="" set PLATFORM=xhs
set KW_FILE=%~2
set SERVER_URL=%POSE_SERVER%
if "%SERVER_URL%"=="" set SERVER_URL=http://127.0.0.1:3000

if "%KW_FILE%"=="" (
  node scripts\collect_for_missing.mjs --server "%SERVER_URL%" --platform "%PLATFORM%" --limit 8 --max-per-keyword 9 --delay-sec 10
) else (
  node scripts\collect_for_missing.mjs --server "%SERVER_URL%" --platform "%PLATFORM%" --keywords-file "%KW_FILE%" --limit 8 --max-per-keyword 9 --delay-sec 10
)
if errorlevel 1 (
  echo.
  echo [提示] 若提示登录态失效，请先进入 tools\MediaCrawler 扫码刷新登录状态后再重试。
  exit /b 1
)
