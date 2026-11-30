@echo off
rem Creates .env and config.json in this checkout from .env.example and
rem config.example.json. A file that is already there is left as it is.
rem
rem   setup.bat
setlocal EnableExtensions

set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"
cd /d "%ROOT_DIR%"

if "%~1"=="-h" goto help
if "%~1"=="--help" goto help
if not "%~1"=="" (
    echo unknown option: %1 1>&2
    exit /b 2
)

call :create ".env.example" ".env"
if errorlevel 1 exit /b 1
call :create "config.example.json" "config.json"
if errorlevel 1 exit /b 1

echo.
echo Edit them for this machine, then:
echo   tnel start
exit /b 0

:help
echo Creates .env and config.json in this checkout from .env.example and
echo config.example.json. A file that is already there is left as it is.
echo.
echo   setup.bat
exit /b 0

rem :create EXAMPLE FILE
:create
if exist "%~2" (
    echo %~2 already exists - left as it is
    exit /b 0
)
if not exist "%~1" (
    echo error: %~1 is missing from %ROOT_DIR%. 1>&2
    exit /b 1
)
copy /y "%~1" "%~2" >nul
if errorlevel 1 (
    echo error: could not create %~2. 1>&2
    exit /b 1
)
echo Created %~2 from %~1
exit /b 0
