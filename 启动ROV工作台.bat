@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto install_node
goto check_node_version

:install_node
echo 未检测到 Node.js，正在通过 winget 安装长期支持版……
where winget >nul 2>nul
if errorlevel 1 goto node_manual
winget install --id OpenJS.NodeJS.LTS --exact --accept-package-agreements --accept-source-agreements
if errorlevel 1 goto node_manual
set "PATH=%PATH%;%ProgramFiles%\nodejs"
where node >nul 2>nul
if errorlevel 1 goto node_manual

:check_node_version
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=12)?0:1)"
if errorlevel 1 goto node_old

echo 正在安装项目依赖……
for /f %%H in ('powershell -NoProfile -Command "(Get-FileHash package-lock.json -Algorithm SHA256).Hash"') do set "LOCK_HASH=%%H"
if not exist node_modules\.rov-lock-hash goto install_dependencies
set /p INSTALLED_HASH=<node_modules\.rov-lock-hash
if not "%LOCK_HASH%"=="%INSTALLED_HASH%" goto install_dependencies
goto dependencies_ready

:install_dependencies
call npm ci
if errorlevel 1 goto install_failed
>node_modules\.rov-lock-hash echo %LOCK_HASH%

:dependencies_ready

echo 工作台启动后会在浏览器中打开。关闭此窗口即可停止服务。
start "" /min powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep 3; Start-Process 'http://127.0.0.1:5173/'"
call npm run dev
goto end

:node_manual
echo.
echo 请先从 https://nodejs.org/ 安装 Node.js 22.12 或更新的 LTS 版本，然后重新双击此文件。
pause
goto end

:node_old
echo 当前 Node.js 版本不符合要求，需要 22.12 或更新的主版本。
echo 请升级 Node.js 后重新启动。
pause
goto end

:install_failed
echo 依赖安装失败。请检查网络连接后重新运行此文件。
pause
goto end

:end
endlocal
