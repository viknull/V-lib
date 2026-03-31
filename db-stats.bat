@echo off
cd /d "%~dp0"
call npx tsx scripts/db-stats.ts
pause
