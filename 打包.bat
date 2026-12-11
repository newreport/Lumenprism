@echo off
rem ============================================================
rem  Lumenprism packager (build bundle + electron-builder)
rem  Kept ASCII-only on purpose: cmd code page cannot be trusted.
rem
rem  Steps:
rem    1. install deps
rem    2. stop running instances (they lock dist\win-unpacked)
rem    3. clean previous output (cmd rmdir, not node fs.rm)
rem    4. build renderer/main bundles
rem    5. switch better-sqlite3 to the Electron ABI
rem    6. electron-builder (nsis + portable) + portable pointer + integrity
rem    7. verify the result by REALLY launching the exe
rem
rem  Why steps 5-7 exist (all three were real "app won't start" bugs):
rem    - better-sqlite3 ships one .node per runtime ABI. npm install leaves
rem      the Node ABI in place; if it is packaged as-is the app dies on
rem      startup with NODE_MODULE_VERSION mismatch and exits 0 with no
rem      window. Step 5 swaps in the Electron ABI and loads it in Electron
rem      to prove it works before packaging.
rem    - a build run in a low-integrity shell leaves the output marked
rem      "Low Mandatory Level"; Windows then silently refuses to launch it.
rem      Step 6 raises it to Medium and re-checks.
rem    - "packaging succeeded" does not mean "the app starts". Step 7
rem      launches the exe and requires a real window.
rem ============================================================
setlocal
cd /d "%~dp0"

set "ELECTRON_RUN_AS_NODE="
set "NODE_OPTIONS="

if not exist "node_modules" goto :install
echo [1/7] Dependencies already installed.
goto :stop

:install
echo [1/7] Installing dependencies, this may take a few minutes...
call npm install
if errorlevel 1 goto :failed

:stop
rem electron-builder overwrites dist\win-unpacked file by file. A running
rem instance keeps icudtl.dat (and friends) open -> EBUSY -> build dies.
echo [2/7] Stopping running Lumenprism instances...
taskkill /F /IM Lumenprism.exe >nul 2>&1
if errorlevel 1 echo        (none running)
rem give the OS a moment to release the file handles.
rem ping instead of timeout: timeout refuses to run under redirected stdin.
ping -n 3 127.0.0.1 >nul 2>&1

:clean
rem rmdir is a cmd builtin. Tooling that patches node's fs.rm cannot
rem intercept it, so a stale staging dir always gets removed - even
rem when a previous run died half way through.
echo [3/7] Cleaning previous output...
if exist "dist" rmdir /s /q "dist"

echo [4/7] Building application bundles...
call npm run build
if errorlevel 1 goto :failed

rem ---- step 5: native module ABI -----------------------------------
rem MUST run before electron-builder. Without it the packaged app contains
rem the Node-ABI better_sqlite3.node and dies on startup with
rem "NODE_MODULE_VERSION mismatch", exit code 0, no window, no error dialog.
rem The script asks Electron itself which ABI it needs, falls back to the
rem npmmirror prebuild when GitHub times out, and refuses to continue
rem unless Electron really loads the module.
echo [5/7] Switching better-sqlite3 to the Electron ABI...
call npm run sqlite:electron
if errorlevel 1 goto :failed

rem ---- step 6: package ---------------------------------------------
rem Mirrors are set up front: the GitHub download is the flaky part, not
rem a last-resort retry.
set "ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/"
set "ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/"

rem TEMP must point INSIDE the project. The NSIS and portable targets
rem unpack a helper (elevate.exe) into %TEMP% and execute it; when the
rem project directory is on the antivirus allow-list but %TEMP% is not,
rem that helper gets quarantined and electron-builder dies with
rem ERR_ELECTRON_BUILDER_CANNOT_EXECUTE - which looks exactly like
rem "packaging triggers the antivirus". Verified: with TEMP inside the
rem project both targets build; with the system TEMP they fail.
rem tools/run-with-local-temp.mjs does this; call it instead of npm.
echo [6/7] Packaging with electron-builder (x64: nsis + portable)...
call node tools/run-with-local-temp.mjs npm run dist -w @lumenprism/desktop
if errorlevel 1 goto :failed

echo       Writing portable pointer...
call node tools/write-portable-pointer.mjs
if errorlevel 1 goto :failed

echo       Fixing artifact integrity level...
call node tools/fix-artifact-integrity.mjs dist
if errorlevel 1 goto :badintegrity

rem ---- verify the produced build is complete ------------------------
rem electron-builder can report success and still leave a half-copied
rem Electron distribution. Check the runtime files the app needs.
if not exist "dist\win-unpacked\Lumenprism.exe" goto :badpackage
if not exist "dist\win-unpacked\resources.pak" goto :badpackage
if not exist "dist\win-unpacked\chrome_100_percent.pak" goto :badpackage
if not exist "dist\win-unpacked\snapshot_blob.bin" goto :badpackage
if not exist "dist\win-unpacked\locales" goto :badpackage
if not exist "dist\win-unpacked\resources\app.asar" goto :badpackage

rem ---- step 7: actually launch it -----------------------------------
rem The only check that catches "packaged fine, will not start".
echo [7/7] Launching the packaged exe to verify it really starts...
call npm run qa:exe
if errorlevel 1 goto :badlaunch

echo.
echo Packaging finished. Outputs are in the "dist" folder:
echo   dist\win-unpacked\Lumenprism.exe              ^(no installer needed^)
echo   dist\Lumenprism-^<version^>-setup.exe         ^(NSIS installer^)
echo   dist\Lumenprism-^<version^>-portable.exe      ^(single-file portable^)
echo.
echo Data lives in "data" next to the exe by default. See docs\BUILD.md.
call :pause
endlocal
exit /b 0

:badpackage
echo.
echo [ERROR] Packaging reported success but the output is incomplete.
echo         Check the "dist\win-unpacked" folder, then run this script again.
call :pause
endlocal
exit /b 1

:badintegrity
echo.
echo [ERROR] The packaged files are still marked Low Mandatory Level.
echo         Windows silently refuses to launch such binaries, so the build
echo         is NOT usable yet. Run this from a normal (Medium integrity)
echo         console - a shell started by a sandboxed tool is Low IL and
echo         cannot raise the label itself.
call :pause
endlocal
exit /b 1

:badlaunch
echo.
echo [ERROR] The package was produced but the app does NOT start.
echo         Read the [exe] FAIL lines above - they name the actual cause.
echo         The most common one is a better-sqlite3 ABI mismatch, which
echo         step 5 is supposed to prevent; re-run this script and watch
echo         step 5's output.
call :pause
endlocal
exit /b 1

:failed
echo.
echo [ERROR] Packaging failed. Read the messages above.
call :pause
endlocal
exit /b 1

rem ============================================================
rem  :pause - wait for a key press, but ONLY in an interactive run.
rem
rem  A bare "pause" is a trap in batch files: cmd reads the console
rem  input buffer, not stdin, so it blocks forever even when stdin is
rem  a pipe (IDE, CI, agent runner, scheduled task). The script then
rem  looks hung. Verified: pause blocks on a piped stdin and only
rem  returns when the console input is discarded.
rem
rem  So we detect a real console first and only then wait. When no
rem  human is attached the call returns immediately.
rem
rem  Detection order:
rem    1. node  - process.stdin.isTTY is true only for a console.
rem    2. powershell - [Console]::IsInputRedirected is false for a console.
rem  If neither tool is usable we skip the wait: never block.
rem
rem  Note: "mode con" is NOT a valid guard - it succeeds in every
rem  context (piped, NUL and real console alike).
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
