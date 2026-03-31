@echo off
echo Seeding import sources...
npx tsx scripts/seed-sources.ts
if %ERRORLEVEL% neq 0 (
    echo ERROR: seed-sources failed
    pause
    exit /b 1
)
echo Done.
pause
