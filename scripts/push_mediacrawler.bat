@echo off
chcp 65001 >nul
cd /d "%~dp0\.."
echo ====================================================================
echo   将 tools\MediaCrawler 采集好的本地图片一键推送至「发现新图」待审池
echo ====================================================================
set SRC_DIR=%~1
if "%SRC_DIR%"=="" set SRC_DIR=tools\MediaCrawler\data
if not exist "%SRC_DIR%" (
  echo 尚未检测到 %SRC_DIR% 采集图片目录。
  echo 请先进入 tools\MediaCrawler 按其说明扫码运行抖音/小红书采集，或直接传入你的图片目录：
  echo   scripts\push_mediacrawler.bat "D:\你的采集图片目录"
  exit /b 1
)
node scripts\push_local_crawler.mjs --dir "%SRC_DIR%" --server http://127.0.0.1:3000 --channel 爆款
