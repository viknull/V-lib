@echo off
cd /d "%~dp0"

echo ===================================
echo   book-lib: Production server
echo ===================================
echo.

if not exist "data\library.db" (
    echo Database not found. Running init...
    echo.
    call "%~dp0db-init.bat"
    echo.
)

echo [1/2] Building project...
call npx next build
if errorlevel 1 (
    echo ERROR: Build failed
    pause
    exit /b 1
)
echo.

echo [2/2] Starting server...
echo http://localhost:3000
echo.
call npx next start --port 1099
