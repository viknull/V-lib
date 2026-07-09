@echo off
setlocal
cd /d "%~dp0"
set "PORT=1099"
set "HOST=192.168.1.108"
set "NEXT_CMD=npx next"

echo ===================================
echo   book-lib: Production server
echo ===================================
echo.

where pnpm >nul 2>nul
if not errorlevel 1 (
    set "NEXT_CMD=pnpm exec next"
)

echo Runtime:
echo   Node:
call node -v
echo   Next:
call %NEXT_CMD% --version
echo.

echo [1/4] Checking native dependencies...
call node scripts/ensure-native-deps.mjs
if errorlevel 1 (
    echo ERROR: Native dependency check failed.
    pause
    exit /b 1
)
echo.

if not exist "data\library.db" (
    echo Database not found. Running init...
    echo.
    call "%~dp0db-init.bat"
    echo.
)

echo [2/4] Cleaning previous Next.js build...
if exist ".next" (
    rmdir /s /q ".next"
    if errorlevel 1 (
        echo ERROR: Failed to remove .next. Stop running Next.js processes and try again.
        pause
        exit /b 1
    )
)
echo.

echo [3/4] Building project...
call pnpm build
if errorlevel 1 (
    echo ERROR: Build failed
    pause
    exit /b 1
)
echo.

echo [4/4] Starting server...
netstat -ano | findstr /R /C:":%PORT% .*LISTENING" > "%TEMP%\book-lib-port-%PORT%.txt"
if not errorlevel 1 (
    type "%TEMP%\book-lib-port-%PORT%.txt"
    echo ERROR: Port %PORT% is already in use. Stop the process above or change PORT in start-prod.bat.
    pause
    exit /b 1
)
del "%TEMP%\book-lib-port-%PORT%.txt" >nul 2>nul

echo http://%HOST%:%PORT%
echo.
call %NEXT_CMD% start --hostname %HOST% --port %PORT%
