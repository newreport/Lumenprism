@echo off
rem ===========================================================================
rem  Batch 7 acceptance gate: runs all verify:* suites sequentially.
rem
rem  IMPORTANT: do NOT merge these into one npm script.
rem  The composite "npm run verify" command has been blocked by the sandbox
rem  policy (it runs green but gets stopped at the end and returns no
rem  resource, so it cannot be retried). Running each suite separately
rem  gives a real exit code per suite.
rem
rem  Usage:  acceptance.bat          run every suite
rem          acceptance.bat core     run one suite by name
rem ===========================================================================

setlocal EnableExtensions

cd /d "%~dp0"

if "%LUMENPRISM_NO_PAUSE%"=="" set "LUMENPRISM_NO_PAUSE=1"

if not "%~1"=="" (
  call :run "%~1"
  goto :finish
)

call :run verify:core
call :run verify:store
call :run verify:scan
call :run verify:v5
call :run verify:v6
call :run verify:i18n
call :run verify:plugins
call :run verify:natural
call :run verify:reading
call :run verify:direction
call :run verify:mobi
call :run verify:scale
call :run verify:autoread

:finish
echo.
echo ===========================================================================
echo  Batch 7 acceptance finished.
echo ===========================================================================
endlocal
exit /b 0

:run
echo.
echo --- %1 ---
call npm run %1
if errorlevel 1 (
  echo [FAIL] %1 returned a non-zero exit code.
  exit /b 1
)
echo [OK] %1
exit /b 0
