@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ========================================================
echo   人像拍照动作大全 · 本地一键启动 (http://127.0.0.1:3000)
echo ========================================================
if not exist "web\dist\index.html" (
  echo 正在构建前端静态页面...
  call npm.cmd --prefix web run build
)
if not exist "server\data\pose-studio.db" (
  echo 正在初始化种子动作库与双档 WebP 图片...
  call npm.cmd --prefix server run seed
)
set HOST=127.0.0.1
start "" "http://127.0.0.1:3000"
call npm.cmd --prefix server start
