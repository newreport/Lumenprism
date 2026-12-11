@echo off
rem ============================================================
rem  Lumenprism launcher
rem  Kept ASCII-only on purpose: cmd code page cannot be trusted.
rem  File name may be Chinese, file content must be plain ASCII.
rem
rem  Usage:
rem    (this script)          start packaged build if usable, else dev mode
rem    (this script) dev      force dev mode (skip packaged build)
rem ============================================================
setlocal
cd /d "%~dp0"

rem These two vars are injected by some shells/tools; leaving them set
rem makes electron run as plain Node and crash with "app is undefined".
rem NOTE: in cmd, `set "VAR="` really removes the variable. Do NOT
rem replace it with `set VAR= ` (trailing space) - that keeps it defined.
set "ELECTRON_RUN_AS_NODE="
set "NODE_OPTIONS="

set "FORCE_DEV=%~1"
if /i "%FORCE_DEV%"=="dev" goto :devmode

set "PACKAGED_DIR=dist\win-unpacked"
set "PACKAGED_EXE=%PACKAGED_DIR%\Lumenprism.exe"

rem ---- packaged build integrity gate -------------------------------
rem An interrupted packaging run leaves a half-copied Electron
rem distribution behind (resources.pak / locales / *.pak missing).
rem Electron still launches that, but the window renders broken with
rem "Failed to load resources.pak" on stderr and no usable UI.
rem Check BEFORE launching, otherwise the user only sees a broken
rem window and has no idea what happened.
if exist "%PACKAGED_EXE%" goto :checkpack
goto :devmode

:checkpack
set "PACKAGE_BROKEN="
if not exist "%PACKAGED_DIR%\resources.pak" set "PACKAGE_BROKEN=1"
if not exist "%PACKAGED_DIR%\chrome_100_percent.pak" set "PACKAGE_BROKEN=1"
if not exist "%PACKAGED_DIR%\snapshot_blob.bin" set "PACKAGE_BROKEN=1"
if not exist "%PACKAGED_DIR%\locales" set "PACKAGE_BROKEN=1"
if not exist "%PACKAGED_DIR%\resources\app.asar" set "PACKAGE_BROKEN=1"

rem ---- native module ABI gate ---------------------------------------
rem A packaged build can be file-complete and still fail to start when the
rem better-sqlite3 .node inside it was built for a different ABI. The app
rem then exits immediately with code 0 and no window, which looks exactly
rem like "nothing happened". Cheap to detect here, impossible to see later.
if not exist "%PACKAGED_DIR%\resources\app.asar.unpacked\node_modules\better-sqlite3\build\Release\better_sqlite3.node" set "PACKAGE_BROKEN=1"

rem ---- integrity level gate -----------------------------------------
rem Files written by a low-integrity shell are marked Low Mandatory Level
rem and Windows silently refuses to load them. Detect it before launching,
rem otherwise the user just sees nothing happen.
rem Ask the shell host, not findstr: icacls writes UTF-16, and findstr
rem reads that as "Unicode format" and returns errorlevel 1 regardless of
rem the content - the gate would silently never fire. Verified both ways.
rem Exit code 1 means Low Mandatory Level was found.
powershell -NoProfile -NonInteractive -Command "if (icacls '%PACKAGED_EXE%' | Select-String -SimpleMatch 'Low Mandatory') { exit 1 } else { exit 0 }" >nul 2>&1
if errorlevel 1 set "PACKAGE_BROKEN=1"

if defined PACKAGE_BROKEN goto :brokenpack
echo [1/1] Starting packaged build: %PACKAGED_EXE%
start "" "%PACKAGED_EXE%"
goto :end

:brokenpack
echo [WARN] The packaged build in "%PACKAGED_DIR%" cannot be trusted:
echo        - runtime files are missing (an interrupted packaging run), or
echo        - the native module is absent, or
echo        - the exe is marked Low Mandatory Level and Windows will
echo          silently refuse to launch it.
echo.
echo        Fix: run the packaging script in this folder to rebuild it.
echo        Falling back to dev mode so the project still starts.
echo.

:devmode
if not exist "node_modules" goto :install
echo [1/3] Dependencies already installed.
goto :buildcheck

:install
echo [1/3] Installing dependencies, this may take a few minutes...
call npm install
if errorlevel 1 goto :failed

:buildcheck
if not exist "apps\desktop\out\main\index.js" goto :build
if not exist "apps\desktop\out\renderer\index.html" goto :build
echo [2/3] Build output already present.
goto :launch

:build
echo [2/3] Building application bundles...
call npm run build
if errorlevel 1 goto :failed

:launch
echo [3/3] Launching electron dev host...
if exist "node_modules\.bin\electron.cmd" goto :launchbin
call npx electron apps\desktop
if errorlevel 1 goto :failed
goto :end

:launchbin
call "node_modules\.bin\electron.cmd" apps\desktop
if errorlevel 1 goto :failed
goto :end

:failed
echo.
echo [ERROR] Startup failed. Read the messages above.
echo         Hint: run "npm install" and "npm run build" manually to see details.
call :pause
endlocal
exit /b 1

:end
endlocal
exit /b 0

rem ============================================================
rem  :pause - wait for a key press, but ONLY in an interactive run.
rem
rem  A bare "pause" is a trap in batch files: cmd reads the console
rem  input buffer, not stdin, so it blocks forever even when stdin is
rem  a pipe (IDE, CI, agent runner, scheduled task). The script then
rem  looks hung. Verified: pause blocks on a piped stdin and only
rem  returns when the whole console input is discarded.
rem
rem  So we detect a real console first and only then wait. When no
rem  human is attached the call returns immediately.
rem
rem  Detection order:
rem    1. node  - process.stdin.isTTY is true only for a console.
rem    2. powershell - [Console]::IsInputRedirected is false for a console.
rem  If neither tool is usable we skip the wait: never block.
rem ============================================================
:pause
if "%LUMENPRISM_NO_PAUSE%"=="1" exit /b 0
call :detect_console
if /i not "%LP_INTERACTIVE%"=="TTY" exit /b 0
echo.
pause
exit /b 0

rem ---- fill LP_INTERACTIVE with TTY / NOTTY / (empty = unknown) -----
:detect_console
set "LP_INTERACTIVE="
if not defined TEMP exit /b 0
set "LP_DETECT=%TEMP%\lumenprism-interactive-%RANDOM%.txt"
if exist "%LP_DETECT%" del /q "%LP_DETECT%" >nul 2>&1
where node >nul 2>&1
if not errorlevel 1 goto :detect_node
powershell -NoProfile -NonInteractive -Command "if ([Console]::IsInputRedirected) { 'REDIR' } else { 'TTY' }" > "%LP_DETECT%" 2>nul
goto :detect_read
:detect_node
node -e "process.stdout.write((process.stdin.isTTY ? 'TTY' : 'NOTTY') + '\n')" > "%LP_DETECT%" 2>nul
:detect_read
if exist "%LP_DETECT%" set /p "LP_INTERACTIVE=" < "%LP_DETECT%"
if exist "%LP_DETECT%" del /q "%LP_DETECT%" >nul 2>&1
exit /b 0
