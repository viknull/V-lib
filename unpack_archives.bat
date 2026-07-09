@echo off
setlocal

if "%~1"=="" goto usage
if "%~2"=="" goto usage

set "ARG1=%~1"
set "ARG2=%~2"
if "%ARG1:~-1%"=="\" set "ARG1=%ARG1:~0,-1%"
if "%ARG2:~-1%"=="\" set "ARG2=%ARG2:~0,-1%"

python "%~dp0unpack_archives.py" "%ARG1%" "%ARG2%"
goto end

:usage
echo Использование: unpack_archives.bat "C:\папка\с\архивами" "C:\папка\назначения"

:end
endlocal
