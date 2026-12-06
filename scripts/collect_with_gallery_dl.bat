@echo off
chcp 65001 >nul
cd /d "%~dp0\.."
echo ====================================================================
echo   gallery-dl 批量抓取公开画廊并自动推送至「发现新图」待审池
echo   用法：scripts\collect_with_gallery_dl.bat "目标网页URL" [频道:获奖/电影/番剧/爆款]
echo ====================================================================
set TARGET_URL=%~1
set CHANNEL=%~2
if "%CHANNEL%"=="" set CHANNEL=获奖
if "%TARGET_URL%"=="" (
  echo 请输入要抓取的画廊或作品集 URL，例如：
  echo   scripts\collect_with_gallery_dl.bat "https://monoawards.com/winners-gallery/monochrome-awards-2025/professional/portrait/" 获奖
  exit /b 1
)
set OUT_DIR=tools\gallery_dl_out
if not exist "%OUT_DIR%" mkdir "%OUT_DIR%"
python -m gallery_dl --range 1-15 -D "%OUT_DIR%" "%TARGET_URL%"
node scripts\push_local_crawler.mjs --dir "%OUT_DIR%" --server http://127.0.0.1:3000 --channel "%CHANNEL%"
