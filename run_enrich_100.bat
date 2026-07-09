@echo off
chcp 65001 >nul
echo ========================================
echo Обогащение метаданных книг из Z-Library
echo ========================================
echo.

:: Проверяем, существует ли Python
python --version >nul 2>&1
if errorlevel 1 (
    echo ОШИБКА: Python не найден!
    pause
    exit /b 1
)

:: Проверяем зависимости
python -c "import requests; import bs4; import tqdm; import pymysql" >nul 2>&1
if errorlevel 1 (
    echo Установка зависимостей...
    pip install requests beautifulsoup4 tqdm pymysql
    echo.
)

:: Запуск скрипта на 100 книг
echo.
echo Выберите режим:
echo   1 - С MySQL (быстрее, сначала поиск в flib/libgen)
echo   2 - Без MySQL (только Z-Library)
echo.
set /p mode="Введите режим (1/2) [по умолчанию 1]: "

if "%mode%"=="2" (
    echo.
    echo Запуск обработки 100 книг БЕЗ MySQL...
    python enrich-books-from-zlib.py --limit 100 --update-sql --no-mysql
) else (
    echo.
    echo Запуск обработки 100 книг с MySQL...
    python enrich-books-from-zlib.py --limit 100 --update-sql
)

echo.
echo ========================================
echo Готово!
echo ========================================
echo.
pause
