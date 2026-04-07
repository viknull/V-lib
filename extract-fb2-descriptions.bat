@echo off
setlocal

set INPX_FILE=\\192.168.1.73\database\flib\fb2.flibusta.lib.rus.ec.7z.inpx
set ARCHIVES_PATH=\\192.168.1.73\database\flib
set OUTPUT_DIR=\\192.168.1.73\database\flib\description

rem Параллельность: папок / файлов внутри папки / одновременных pack-операций
rem PACK_CONCURRENCY=1 — PPMd mx=9 тяжёлый, больше 1-2 перегружает CPU
set CONCURRENCY=3
set FILE_CONCURRENCY=16
set PACK_CONCURRENCY=1

cd /d "%~dp0"

echo ============================================================
echo  FB2 Description Extractor
echo ============================================================
echo  INPX    : %INPX_FILE%
echo  Archives: %ARCHIVES_PATH%
echo  Output  : %OUTPUT_DIR%
echo  Threads : %CONCURRENCY% folders x %FILE_CONCURRENCY% files, %PACK_CONCURRENCY% pack
echo ============================================================
echo.

npx tsx scripts/extract-fb2-descriptions.ts "%INPX_FILE%" "%ARCHIVES_PATH%" "%OUTPUT_DIR%"

echo.
if %ERRORLEVEL% neq 0 (
    echo ERROR: script exited with code %ERRORLEVEL%
) else (
    echo Completed successfully.
)

endlocal
pause
