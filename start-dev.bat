@echo off
cd /d "%~dp0"

echo ===================================
echo   book-lib: Dev server
echo ===================================
echo.

if not exist "data\library.db" (
    echo Database not found. Running init...
    echo.
    call "%~dp0db-init.bat"
    echo.
)

echo Starting Next.js dev server...
echo http://localhost:3000
echo.
call npx next dev --port 1099
