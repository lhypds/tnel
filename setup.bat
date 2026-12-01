@echo off
rem Installs the dependencies (pnpm install), then creates .env in this checkout
rem from .env.example. A .env that is already there is left as it is.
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

where pnpm >nul 2>nul
if errorlevel 1 (
    echo error: pnpm is not installed ^(npm install -g pnpm^). 1>&2
    exit /b 1
)
rem pnpm is a .cmd on Windows: without `call`, this script would end with it.
call pnpm install
if errorlevel 1 exit /b 1
echo.

call :create ".env.example" ".env"
if errorlevel 1 exit /b 1

echo.
echo Edit it for this machine, then:
echo   tnel start
exit /b 0

:help
echo Installs the dependencies (pnpm install), then creates .env in this checkout
echo from .env.example. A .env that is already there is left as it is.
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
