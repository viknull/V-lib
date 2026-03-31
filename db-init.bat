@echo off
echo ===================================
echo   book-lib: Database init
echo ===================================
echo.

cd /d "%~dp0"

echo [1/2] Installing dependencies...
call pnpm install
if errorlevel 1 (
    echo ERROR: pnpm install failed
    pause
    exit /b 1
)
echo.

echo [2/2] Creating database (schema + seed)...
call npx tsx scripts/create-db.ts
if errorlevel 1 (
    echo ERROR: Database creation failed
    pause
    exit /b 1
)
echo.

echo ===================================
echo   Database ready: data\library.db
echo   - 12 libraries with subcategories
echo   - Default users (admin/admin)
echo ===================================
pause
