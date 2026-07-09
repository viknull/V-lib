"""
Скрипт для обогащения метаданных книг из БД library.db через запросы к ru.z-lib.fm

Алгоритм:
1. Загружает книги из БД, у которых недостаточно метаданных (нет авторов, года, ISBN и т.д.)
2. Выполняет поиск на https://ru.z-lib.fm/s/[ИМЯ КНИГИ]
3. Извлекает ссылку на первую книгу из результатов поиска
4. Переходит на страницу книги и извлекает метаданные
5. Сохраняет результат в SQLite БД zlib_enrichment.db

Использование:
    python enrich-books-from-zlib.py [--limit 100] [--dry-run]
"""

import sqlite3
import requests
import json
import os
import re
import time
import argparse
import logging
from datetime import datetime
from urllib.parse import quote, urljoin
from bs4 import BeautifulSoup
from pathlib import Path
from tqdm import tqdm
import pymysql

# Конфигурация MySQL
MYSQL_CONFIG = {
    'host': '192.168.1.73',
    'user': 'root',
    'password': 'masterkey',
    'charset': 'utf8mb4'
}

# MySQL-кэш для поиска
_mysql_conn = None

def get_mysql_connection():
    """Получает или создаёт соединение с MySQL"""
    global _mysql_conn
    if _mysql_conn is None:
        try:
            _mysql_conn = pymysql.connect(**MYSQL_CONFIG)
        except Exception as e:
            logger.warning(f"  MySQL подключение не удалось: {e}")
            return None
    return _mysql_conn


def search_mysql_libgen(title: str) -> dict | None:
    """
    Ищет книгу в БД libgen на MySQL.
    Сначала ищет в updated_edited (редактированные данные),
    затем в updated (основные данные).
    Возвращает dict с метаданными или None.
    """
    conn = get_mysql_connection()
    if conn is None:
        return None
    
    try:
        cursor = conn.cursor(pymysql.cursors.DictCursor)
        
        # Поиск по названию, сначала в updated_edited, затем в updated
        # Сортировка по релевантности: точное совпадение → starts with → contains
        for table in ['updated_edited', 'updated']:
            cursor.execute(f"""
                SELECT u.ID, u.Title, u.Author, u.Year, u.Publisher, u.Pages, 
                       u.Series, u.Language, u.Extension, u.Filesize, u.MD5, 
                       u.Identifier, u.Commentary
                FROM {table} u
                WHERE u.Title LIKE %s
                ORDER BY 
                    CASE 
                        WHEN u.Title = %s THEN 1
                        WHEN u.Title LIKE %s THEN 2
                        ELSE 3
                    END,
                    u.Year DESC
                LIMIT 1
            """, (f'%{title}%', title, f'{title}%'))
            
            row = cursor.fetchone()
            if row:
                break
        
        if not row:
            return None
        
        # Ищем описание в description по MD5
        md5 = row.get('MD5', '')
        descr = ''
        toc = ''
        if md5:
            cursor.execute("SELECT descr, toc FROM description WHERE md5 = %s", (md5,))
            desc_row = cursor.fetchone()
            if desc_row:
                descr = (desc_row['descr'] or '').strip()
                toc = (desc_row['toc'] or '').strip()
        
        result = {
            'source': 'libgen',
            'title': row['Title'] or '',
            'author': row['Author'] or '',
            'year': row['Year'] or '',
            'publisher': row['Publisher'] or '',
            'pages': row['Pages'] or '',
            'series': row['Series'] or '',
            'language': row['Language'] or '',
            'extension': row['Extension'] or '',
            'filesize': row['Filesize'] or '',
            'md5': md5 or '',
            'identifier': row.get('Identifier', '') or '',
            'commentary': row.get('Commentary', '') or '',
            'description': descr,
            'toc': toc,
        }
        
        return result
        
    except Exception as e:
        logger.warning(f"  MySQL libgen ошибка: {e}")
        return None


def search_mysql_flib(title: str) -> dict | None:
    """
    Ищет книгу в БД flib на MySQL.
    Возвращает dict с метаданными или None.
    """
    conn = get_mysql_connection()
    if conn is None:
        return None
    
    try:
        cursor = conn.cursor(pymysql.cursors.DictCursor)
        
        # Поиск книги + автор + описание
        cursor.execute("""
            SELECT b.BookId, b.Title, b.Year, b.Language, b.FileType, 
                   b.Pages, b.md5, b.FileSize,
                   GROUP_CONCAT(
                       CONCAT_WS(' ', an.LastName, an.FirstName, an.MiddleName) 
                       SEPARATOR '; '
                   ) as authors,
                   ba.Body as description
            FROM libbook b
            LEFT JOIN libavtor av ON b.BookId = av.BookId
            LEFT JOIN libavtorname an ON av.AvtorId = an.AvtorId
            LEFT JOIN libbannotations ba ON b.BookId = ba.BookId
            WHERE b.Title LIKE %s AND b.Deleted = 0
            GROUP BY b.BookId
            ORDER BY 
                CASE 
                    WHEN b.Title = %s THEN 1
                    WHEN b.Title LIKE %s THEN 2
                    ELSE 3
                END,
                b.Year DESC
            LIMIT 1
        """, (f'%{title}%', title, f'{title}%'))
        
        row = cursor.fetchone()
        if not row:
            return None
        
        result = {
            'source': 'flib',
            'title': row['Title'] or '',
            'author': row['authors'] or '',
            'year': row['Year'] or '',
            'language': row['Language'] or '',
            'extension': row['FileType'] or '',
            'filesize': row['FileSize'] or '',
            'pages': row['Pages'] or '',
            'md5': row['md5'].decode() if isinstance(row['md5'], bytes) else (row['md5'] or ''),
            'description': (row['description'] or '').strip(),
        }
        
        return result
        
    except Exception as e:
        logger.warning(f"  MySQL flib ошибка: {e}")
        return None


def search_mysql(title: str) -> dict | None:
    """
    Ищет книгу сначала в flib, затем в libgen.
    Возвращает первый найденный результат с наибольшей релевантностью.
    """
    logger.info(f"  MySQL поиск...")
    
    # Сначала flib (может быть более релевантным для русских книг)
    result_flib = search_mysql_flib(title)
    if result_flib and result_flib.get('description'):
        logger.info(f"  flib найдено: {result_flib['title']} by {result_flib['author'][:50]}")
        return result_flib
    
    # Затем libgen
    result_libgen = search_mysql_libgen(title)
    if result_libgen and result_libgen.get('description'):
        logger.info(f"  libgen найдено: {result_libgen['title']} by {result_libgen['author'][:50]}")
        return result_libgen
    
    # Возвращаем любой результат (даже без описания)
    if result_flib:
        logger.info(f"  flib найдено (без описания): {result_flib['title']}")
        return result_flib
    if result_libgen:
        logger.info(f"  libgen найдено (без описания): {result_libgen['title']}")
        return result_libgen
    
    logger.info(f"  MySQL: не найдено")
    return None

# Настройка логирования — только в файл, не в консоль
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s [%(levelname)s] %(message)s',
    handlers=[
        logging.FileHandler('zlib_enrichment.log', encoding='utf-8'),
    ]
)
logger = logging.getLogger(__name__)

# Прогресс-бар будет в консоли, логи — только в файл

BASE_URL = 'https://ru.z-lib.fm'
OUTPUT_DIR = Path('data/test6/zlib_metadata')
ENRICHMENT_DB = OUTPUT_DIR / 'zlib_enrichment.db'

# Задержки
NORMAL_DELAY = 1.0          # 1 секунда между запросами
RATE_LIMIT_DELAY = 60.0     # 1 минута при блокировке

# User-Agent для запросов (как обычный браузер)
HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 YaBrowser/26.3.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
    'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
}


def is_book_incomplete(book: dict) -> bool:
    """Проверяет, нужно ли книге дополнить метаданные"""
    if not book.get('authors'):
        return True
    if not book.get('year'):
        return True
    if not book.get('isbn'):
        return True
    if not book.get('description'):
        return True
    if not book.get('publisher'):
        return True
    return False


def extract_author_surname(author_name: str) -> str:
    """
    Извлекает фамилию автора из полного имени.
    
    Примеры:
        'Замяткин Николай' -> 'замяткин'
        'Перельман Яков Исидорович' -> 'перельман'
        'Бьюзен, Тони' -> 'бьюзен'
        'Тони Бьюзен' -> 'бьюзен'
    """
    if not author_name:
        return ''
    
    # Убираем иницилы (однобуквенные части с точкой или без)
    cleaned = re.sub(r'\b[А-ЯA-Z]\.\s*', '', author_name)
    cleaned = re.sub(r'\b[А-ЯA-Z]\b', '', cleaned)
    
    # Разбиваем по пробелам, запятым, точкам
    parts = re.split(r'[\s,]+', cleaned.strip())
    parts = [p.strip().rstrip('.') for p in parts if p.strip()]
    
    if not parts:
        return ''
    
    # Фамилия обычно первая часть имени (в формате "Фамилия Имя Отчество")
    # Или последняя (в формате "Имя Фамилия")
    # Берём самую длинную часть как наиболее вероятную фамилию
    surname = max(parts, key=len)
    
    return surname.lower().strip()


def authors_match(author1: str, author2: str) -> bool:
    """
    Сравнивает двух авторов по фамилии (без инициалов).
    Возвращает True, если фамилии совпадают.
    """
    surname1 = extract_author_surname(author1)
    surname2 = extract_author_surname(author2)
    
    if not surname1 or not surname2:
        return False
    
    # Точное совпадение
    if surname1 == surname2:
        return True
    
    # Частичное совпадение (одна фамилия содержит другую)
    if surname1 in surname2 or surname2 in surname1:
        return True
    
    return False


def load_incomplete_books(db_path: str, limit: int = None) -> list[dict]:
    """Загружает книги с неполными метаданными из БД"""
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row

    # Загружаем книги с основными файлами и авторами
    query = """
        SELECT 
            b.id,
            b.title,
            b.author,
            b.year,
            b.isbn,
            b.description,
            b.language_id,
            b.publisher_id,
            b.pages,
            b.data_quality,
            b.title_sort,
            b.author_sort,
            p.name as publisher_name,
            l.code as language_code,
            -- Основной файл книги (первый по book_files)
            (SELECT bf.file_path 
             FROM book_files bf 
             WHERE bf.book_id = b.id AND bf.is_primary = 1 
             LIMIT 1) as book_file,
            -- Авторы через GROUP_CONCAT
            GROUP_CONCAT(a.name, '; ') as authors
        FROM books b
        LEFT JOIN book_authors ba ON b.id = ba.book_id
        LEFT JOIN enum_authors a ON ba.author_id = a.id
        LEFT JOIN enum_publishers p ON b.publisher_id = p.id
        LEFT JOIN enum_languages l ON b.language_id = l.id
        WHERE b.deleted_at IS NULL
        GROUP BY b.id
        ORDER BY b.id
    """

    cursor = conn.execute(query)
    books = [dict(row) for row in cursor.fetchall()]
    conn.close()

    # Фильтруем книги, которым нужно дополнить метаданные
    incomplete = [b for b in books if is_book_incomplete(b)]
    logger.info(f"Всего книг в БД: {len(books)}, нуждаются в дополнении: {len(incomplete)}")

    if limit:
        incomplete = incomplete[:limit]

    return incomplete


def load_processed_files(enrich_db_path) -> set[str]:
    """Загружает список уже обработанных файлов из БД обогащения"""
    db_path = Path(enrich_db_path) if isinstance(enrich_db_path, str) else enrich_db_path
    if not db_path.exists():
        return set()
    
    try:
        conn = sqlite3.connect(str(db_path))
        cursor = conn.execute("""
            SELECT DISTINCT book_file 
            FROM enrichment_results 
            WHERE book_file IS NOT NULL AND book_file != ''
        """)
        files = {row[0] for row in cursor.fetchall()}
        conn.close()
        return files
    except Exception:
        return set()


def init_enrichment_db(db_path: Path):
    """Инициализирует БД для сохранения результатов обогащения"""
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    
    conn = sqlite3.connect(str(db_path))
    cursor = conn.cursor()
    
    cursor.executescript("""
        CREATE TABLE IF NOT EXISTS enrichment_results (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            book_id INTEGER NOT NULL,
            book_file TEXT,
            original_title TEXT NOT NULL,
            original_author TEXT,
            search_title TEXT,
            search_url TEXT,
            zlib_href TEXT,
            
            -- Данные из поиска (z-bookcard)
            zlib_title TEXT,
            zlib_author TEXT,
            zlib_isbn TEXT,
            zlib_publisher TEXT,
            zlib_year INTEGER,
            zlib_language TEXT,
            zlib_extension TEXT,
            zlib_filesize TEXT,
            zlib_rating REAL,
            zlib_quality REAL,
            zlib_cover_url TEXT,
            
            -- Сверка автора
            author_match INTEGER,
            author_mismatch INTEGER DEFAULT 0,
            
            -- Детальные данные со страницы книги
            detail_description TEXT,
            detail_category TEXT,
            detail_edition TEXT,
            detail_isbn_10 TEXT,
            detail_isbn_13 TEXT,
            detail_file_format TEXT,
            detail_file_size TEXT,
            detail_pages INTEGER,
            detail_tags TEXT,
            detail_keywords TEXT,
            detail_ipfs_cid TEXT,
            
            -- Метаданные запроса
            search_date TEXT,
            search_status TEXT,
            response_code INTEGER,
            error_message TEXT,
            retry_count INTEGER DEFAULT 0,
            
            created_at TEXT DEFAULT (datetime('now')),
            updated_at TEXT DEFAULT (datetime('now')),
            
            UNIQUE(book_id)
        );
        
        CREATE INDEX IF NOT EXISTS idx_enrichment_book_id ON enrichment_results(book_id);
        CREATE INDEX IF NOT EXISTS idx_enrichment_status ON enrichment_results(search_status);
        CREATE INDEX IF NOT EXISTS idx_enrichment_file ON enrichment_results(book_file);
        CREATE INDEX IF NOT EXISTS idx_enrichment_author_match ON enrichment_results(author_match);
    """)
    
    conn.commit()
    conn.close()
    logger.info(f"БД обогащения инициализирована: {db_path}")


def save_to_db(db_path: Path, book_id: int, book_file: str, original_title: str,
               search_data: dict | None, details_data: dict | None,
               search_url: str = None, status: str = 'success',
               response_code: int = None, error: str = None, retry_count: int = 0,
               original_author: str = None, author_match: bool = None):
    """Сохраняет результат обогащения в БД"""
    conn = sqlite3.connect(str(db_path))
    cursor = conn.cursor()
    
    # Определяем author_mismatch
    author_mismatch = 0
    if search_data and search_data.get('author_mismatch'):
        author_mismatch = 1
    
    # Проверяем, существует ли запись
    cursor.execute("SELECT id FROM enrichment_results WHERE book_id = ?", (book_id,))
    exists = cursor.fetchone()
    
    if exists:
        # Обновляем существующую запись
        cursor.execute("""
            UPDATE enrichment_results SET
                book_file = ?,
                original_title = ?,
                original_author = ?,
                search_title = ?,
                search_url = ?,
                zlib_href = ?,
                zlib_title = ?,
                zlib_author = ?,
                zlib_isbn = ?,
                zlib_publisher = ?,
                zlib_year = ?,
                zlib_language = ?,
                zlib_extension = ?,
                zlib_filesize = ?,
                zlib_rating = ?,
                zlib_quality = ?,
                zlib_cover_url = ?,
                author_match = ?,
                author_mismatch = ?,
                detail_description = ?,
                detail_category = ?,
                detail_edition = ?,
                detail_isbn_10 = ?,
                detail_isbn_13 = ?,
                detail_file_format = ?,
                detail_file_size = ?,
                detail_pages = ?,
                detail_tags = ?,
                detail_keywords = ?,
                detail_ipfs_cid = ?,
                search_date = ?,
                search_status = ?,
                response_code = ?,
                error_message = ?,
                retry_count = ?,
                updated_at = datetime('now')
            WHERE book_id = ?
        """, (
            book_file,
            original_title,
            original_author,
            search_data.get('title') if search_data else None,
            search_url,
            search_data.get('href') if search_data else None,
            search_data.get('title') if search_data else None,
            search_data.get('author') if search_data else None,
            search_data.get('isbn') if search_data else None,
            search_data.get('publisher') if search_data else None,
            int(search_data['year']) if search_data and search_data.get('year') and search_data['year'].isdigit() else None,
            search_data.get('language') if search_data else None,
            search_data.get('extension') if search_data else None,
            search_data.get('filesize') if search_data else None,
            float(search_data['rating']) if search_data and search_data.get('rating') else None,
            float(search_data['quality']) if search_data and search_data.get('quality') else None,
            search_data.get('cover_url') if search_data else None,
            int(author_match) if author_match is not None else None,
            author_mismatch,
            details_data.get('description') if details_data else None,
            details_data.get('category') if details_data else None,
            details_data.get('edition') if details_data else None,
            details_data.get('isbn_10') if details_data else None,
            details_data.get('isbn_13') if details_data else None,
            details_data.get('file_format') if details_data else None,
            details_data.get('file_size') if details_data else None,
            details_data.get('pages') if details_data else None,
            json.dumps(details_data.get('tags'), ensure_ascii=False) if details_data and details_data.get('tags') else None,
            json.dumps(details_data.get('keywords'), ensure_ascii=False) if details_data and details_data.get('keywords') else None,
            details_data.get('ipfs_cid') if details_data else None,
            datetime.now().isoformat(),
            status,
            response_code,
            error,
            retry_count,
            book_id
        ))
    else:
        # Вставляем новую запись
        cursor.execute("""
            INSERT INTO enrichment_results (
                book_id, book_file, original_title, original_author, search_title, search_url, zlib_href,
                zlib_title, zlib_author, zlib_isbn, zlib_publisher, zlib_year,
                zlib_language, zlib_extension, zlib_filesize, zlib_rating, zlib_quality,
                zlib_cover_url, author_match, author_mismatch,
                detail_description, detail_category, detail_edition,
                detail_isbn_10, detail_isbn_13, detail_file_format, detail_file_size,
                detail_pages, detail_tags, detail_keywords, detail_ipfs_cid,
                search_date, search_status, response_code, error_message, retry_count
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            book_id,
            book_file,
            original_title,
            original_author,
            search_data.get('title') if search_data else None,
            search_url,
            search_data.get('href') if search_data else None,
            search_data.get('title') if search_data else None,
            search_data.get('author') if search_data else None,
            search_data.get('isbn') if search_data else None,
            search_data.get('publisher') if search_data else None,
            int(search_data['year']) if search_data and search_data.get('year') and search_data['year'].isdigit() else None,
            search_data.get('language') if search_data else None,
            search_data.get('extension') if search_data else None,
            search_data.get('filesize') if search_data else None,
            float(search_data['rating']) if search_data and search_data.get('rating') else None,
            float(search_data['quality']) if search_data and search_data.get('quality') else None,
            search_data.get('cover_url') if search_data else None,
            int(author_match) if author_match is not None else None,
            author_mismatch,
            details_data.get('description') if details_data else None,
            details_data.get('category') if details_data else None,
            details_data.get('edition') if details_data else None,
            details_data.get('isbn_10') if details_data else None,
            details_data.get('isbn_13') if details_data else None,
            details_data.get('file_format') if details_data else None,
            details_data.get('file_size') if details_data else None,
            details_data.get('pages') if details_data else None,
            json.dumps(details_data.get('tags'), ensure_ascii=False) if details_data and details_data.get('tags') else None,
            json.dumps(details_data.get('keywords'), ensure_ascii=False) if details_data and details_data.get('keywords') else None,
            details_data.get('ipfs_cid') if details_data else None,
            datetime.now().isoformat(),
            status,
            response_code,
            error,
            retry_count
        ))
    
    conn.commit()
    conn.close()


def is_rate_limited(response: requests.Response) -> bool:
    """Проверяет, заблокирован ли запрос сервером"""
    # Статус-коды блокировки
    if response.status_code in [403, 429, 503]:
        return True
    
    # Проверяем содержание страницы на признаки блокировки
    content = response.text.lower()
    block_indicators = [
        'too many requests',
        'rate limit',
        'blocked',
        'access denied',
        'captcha',
        'cloudflare',
        'please wait',
        'проверка безопасности',
        'подтвердите, что вы человек',
    ]
    
    for indicator in block_indicators:
        if indicator in content:
            logger.warning(f"  Обнаружен индикатор блокировки: '{indicator}'")
            return True
    
    return False


def make_request_with_retry(url: str, max_retries: int = 3) -> requests.Response | None:
    """Выполняет запрос с обработкой rate limiting и повторными попытками"""
    retry_count = 0
    current_delay = NORMAL_DELAY
    
    while retry_count <= max_retries:
        try:
            logger.info(f"  Запрос #{retry_count + 1}: {url[:100]}...")
            response = requests.get(url, headers=HEADERS, timeout=30)
            
            if is_rate_limited(response):
                logger.warning(f"  Rate limit обнаружен (status: {response.status_code})")
                retry_count += 1
                
                if retry_count <= max_retries:
                    logger.info(f"  Ожидание {RATE_LIMIT_DELAY} секунд перед повторной попыткой...")
                    time.sleep(RATE_LIMIT_DELAY)
                    current_delay = RATE_LIMIT_DELAY
                    continue
                else:
                    logger.error(f"  Превышено количество повторных попыток ({max_retries})")
                    return response
            
            response.raise_for_status()
            return response
            
        except requests.exceptions.Timeout:
            logger.warning(f"  Таймаут запроса (попытка {retry_count + 1})")
            retry_count += 1
            if retry_count <= max_retries:
                time.sleep(RATE_LIMIT_DELAY)
                continue
            raise
        except requests.exceptions.ConnectionError as e:
            logger.warning(f"  Ошибка соединения: {e}")
            retry_count += 1
            if retry_count <= max_retries:
                time.sleep(RATE_LIMIT_DELAY)
                continue
            raise
        except requests.RequestException as e:
            logger.error(f"  Ошибка запроса: {e}")
            raise
    
    return None


# Приоритет форматов файлов (чем меньше индекс, тем лучше)
FORMAT_PRIORITY = ['epub', 'fb2', 'pdf', 'djvu']


def get_format_priority(ext: str) -> int:
    """Возвращает приоритет формата (меньше = лучше)."""
    if not ext:
        return len(FORMAT_PRIORITY)
    ext_lower = ext.lower().strip()
    try:
        return FORMAT_PRIORITY.index(ext_lower)
    except ValueError:
        return len(FORMAT_PRIORITY)


def sort_candidates_by_priority(candidates: list[dict]) -> list[dict]:
    """Сортирует кандидатов по приоритету формата и другим факторам."""
    def sort_key(candidate):
        ext = candidate.get('extension', '') or ''
        fmt_priority = get_format_priority(ext)
        
        # Рейтинг (больше = лучше), используем как дополнительный критерий
        rating = float(candidate.get('rating', 0) or 0)
        
        # Качество (больше = лучше)
        quality = float(candidate.get('quality', 0) or 0)
        
        # Размер файла (больше = лучше, для книг обычно означает полноту)
        filesize = candidate.get('filesize', '') or ''
        # Парсим размер (например "1,80 MB" -> 1.8)
        size_mb = 0
        size_match = re.search(r'([\d,]+)\s*(MB|GB)', filesize)
        if size_match:
            size_str = size_match.group(1).replace(',', '.')
            size_val = float(size_str)
            if size_match.group(2) == 'GB':
                size_val *= 1024
            size_mb = size_val
        
        return (fmt_priority, -quality, -rating, -size_mb)
    
    return sorted(candidates, key=sort_key)


def search_book_on_zlib(title: str, expected_author: str = None, delay: float = NORMAL_DELAY) -> tuple[dict | None, int]:
    """
    Ищет книгу на ru.z-lib.fm
    
    Если указан expected_author, сравнивает фамилию автора из результатов поиска
    с ожидаемой фамилией.

    Возвращает: (dict с данными книги, HTTP status code)
    """
    search_url = f"{BASE_URL}/s/{quote(title)}"
    logger.info(f"  Поиск: {search_url}")
    
    if expected_author:
        logger.info(f"  Ожидаемый автор: {expected_author}")

    try:
        response = make_request_with_retry(search_url)
        if response is None:
            return None, 0
        
        status_code = response.status_code
        
        if status_code != 200:
            logger.warning(f"  Нештатный статус: {status_code}")
            return None, status_code
        
        soup = BeautifulSoup(response.text, 'html.parser')
        
        # Ищем <z-bookcard> внутри #searchResultBox
        search_result_box = soup.find(id='searchResultBox')
        if not search_result_box:
            logger.warning("  Блок searchResultBox не найден")
            return None, status_code
        
        # Извлекаем ВСЕ книги из результатов (может быть несколько)
        all_bookcards = search_result_box.find_all('z-bookcard')
        
        if not all_bookcards:
            logger.info("  Книга не найдена в результатах поиска")
            return None, status_code
        
        logger.info(f"  Найдено результатов: {len(all_bookcards)}")
        
        # Парсим все результаты
        candidates = []
        for idx, bookcard in enumerate(all_bookcards):
            book_data = {
                'href': bookcard.get('href'),
                'isbn': bookcard.get('isbn'),
                'publisher': bookcard.get('publisher'),
                'language': bookcard.get('language'),
                'year': bookcard.get('year'),
                'extension': bookcard.get('extension'),
                'filesize': bookcard.get('filesize'),
                'rating': bookcard.get('rating'),
                'quality': bookcard.get('quality'),
            }
            
            # Извлекаем название и автора из слотов
            title_elem = bookcard.find(attrs={'slot': 'title'})
            author_elem = bookcard.find(attrs={'slot': 'author'})
            
            if title_elem:
                book_data['title'] = title_elem.get_text(strip=True)
            if author_elem:
                book_data['author'] = author_elem.get_text(strip=True)
            
            # Извлекаем URL обложки
            img = bookcard.find('img')
            if img:
                book_data['cover_url'] = img.get('data-src')
            
            candidates.append(book_data)
        
        # Логируем все результаты с форматом
        for idx, c in enumerate(candidates):
            fmt = c.get('extension', '?').upper() or '?'
            author = c.get('author', '(пусто)') or '(пусто)'
            logger.info(f"  [{idx+1}] [{fmt}] {c.get('title', 'N/A')} by {author}")
        
        # Сортируем по приоритету формата (epub > fb2 > pdf > djvu)
        candidates = sort_candidates_by_priority(candidates)
        logger.info(f"  После сортировки по формату: {candidates[0].get('extension', '?').upper()}")
        
        # Если есть ожидаемый автор, ищем совпадение по фамилии
        best_match = None
        if expected_author:
            # Сначала ищем точное совпадение по фамилии
            for candidate in candidates:
                candidate_author = candidate.get('author', '')
                if candidate_author and authors_match(expected_author, candidate_author):
                    best_match = candidate
                    logger.info(f"  ✅ Совпадение автора: '{expected_author}' ↔ '{candidate_author}'")
                    break
            
            # Если не нашли совпадение по автору, выбираем лучший вариант
            if not best_match:
                # Предпочитаем результаты с автором (без пустых авторов)
                with_author = [c for c in candidates if c.get('author', '').strip()]
                if with_author:
                    best_match = with_author[0]
                else:
                    best_match = candidates[0]
                
                best_match['author_mismatch'] = True
                logger.warning(f"  ⚠️ Нет совпадения по автору!")
                logger.warning(f"     Ожидалось: {expected_author}")
                logger.warning(f"     Найдено: {best_match.get('author', '(пусто)')}")
        else:
            # Нет ожидаемого автора — предпочитаем результаты с автором
            with_author = [c for c in candidates if c.get('author', '').strip()]
            if with_author:
                best_match = with_author[0]
            else:
                best_match = candidates[0]
        
        # Обычная задержка после успешного запроса
        time.sleep(delay)

        fmt = best_match.get('extension', '?').upper() or '?'
        logger.info(f"  Выбрано: [{fmt}] {best_match.get('title', 'N/A')} by {best_match.get('author', 'N/A')}")
        return best_match, status_code
        
    except Exception as e:
        logger.error(f"  Ошибка: {e}")
        return None, 0


def get_book_details(href: str, delay: float = NORMAL_DELAY) -> tuple[dict | None, int]:
    """
    Переходит на страницу книги и извлекает подробные метаданные.
    
    Возвращает: (dict с детальными данными, HTTP status code)
    """
    if not href:
        return None, 0
    
    book_url = urljoin(BASE_URL, href)
    logger.info(f"  Страница книги: {book_url}")
    
    try:
        response = make_request_with_retry(book_url)
        if response is None:
            return None, 0
        
        status_code = response.status_code
        
        if status_code != 200:
            logger.warning(f"  Нештатный статус: {status_code}")
            return None, status_code
        
        soup = BeautifulSoup(response.text, 'html.parser')

        details = {}

        # 1. Извлекаем описание и другие данные из JSON-LD (application/ld+json)
        json_ld_content = None
        
        # Ищем ВСЕ JSON-LD блоки через regex
        json_ld_matches = re.findall(
            r'<script\s+type="application/ld\+json"[^>]*>(.*?)</script>',
            response.text, re.DOTALL | re.IGNORECASE
        )
        
        if not json_ld_matches:
            json_ld_matches = re.findall(
                r'<script[^>]*application/ld\+json[^>]*>(.*?)</script>',
                response.text, re.DOTALL | re.IGNORECASE
            )
        
        # Ищем JSON-LD где есть Book (может быть WebSite и Book)
        for content in json_ld_matches:
            content = content.strip()
            # Проверяем что это Book, а не WebSite
            if '"Book"' in content or '"@type": "Book"' in content:
                json_ld_content = content
                break
        
        if json_ld_content:
            try:
                import json as json_module
                import html as html_module
                ld_data = json_module.loads(json_ld_content)
                
                # Описание — декодируем HTML-сущности (&lt;br&gt; → <br> → \n)
                if ld_data.get('description'):
                    raw_desc = ld_data['description'].strip()
                    # Декодируем HTML-сущности
                    decoded = html_module.unescape(raw_desc)
                    # Заменяем <br>, <br/> на новые строки
                    decoded = re.sub(r'<br\s*/?>', '\n', decoded)
                    details['description'] = decoded.strip()
                    logger.info(f"  JSON-LD description: {details['description'][:80]}...")
                
                # ISBN
                if ld_data.get('isbn'):
                    details['isbn'] = str(ld_data['isbn']).replace('-', '').replace(' ', '')
                
                # Страницы
                if ld_data.get('numberOfPages'):
                    try:
                        pages_val = int(ld_data['numberOfPages'])
                        if pages_val > 0:
                            details['pages'] = pages_val
                    except (ValueError, TypeError):
                        pass
                
                # Автор
                author_data = ld_data.get('author')
                if isinstance(author_data, list) and len(author_data) > 0:
                    names = [a.get('name', '') for a in author_data if isinstance(a, dict)]
                    details['author_ld'] = '; '.join(n for n in names if n)
                elif isinstance(author_data, dict):
                    details['author_ld'] = author_data.get('name', '')
                
                # Издатель
                publisher_data = ld_data.get('publisher')
                if isinstance(publisher_data, dict):
                    pub_name = publisher_data.get('name', '')
                    if pub_name and pub_name.strip():
                        details['publisher'] = pub_name.strip()
                
                # Язык
                lang_data = ld_data.get('inLanguage')
                if isinstance(lang_data, dict):
                    lang_name = lang_data.get('name', '')
                    if lang_name:
                        details['language'] = lang_name
                
                # Год публикации
                if ld_data.get('datePublished'):
                    date_str = str(ld_data['datePublished'])
                    year_match = re.search(r'(\d{4})', date_str)
                    if year_match:
                        details['year'] = year_match.group(1)
                
                # Рейтинг из review
                review = ld_data.get('review', {})
                if isinstance(review, dict):
                    rating_data = review.get('reviewRating', {})
                    if isinstance(rating_data, dict):
                        rating_val = rating_data.get('ratingValue', '0')
                        try:
                            details['rating'] = float(str(rating_val).replace(',', '.'))
                        except (ValueError, TypeError):
                            pass
                        rating_count = rating_data.get('ratingCount', 0)
                        try:
                            details['rating_count'] = int(rating_count)
                        except (ValueError, TypeError):
                            pass
                
                logger.info(f"  JSON-LD: найдено {len(details)} полей")
            except Exception as e:
                logger.warning(f"  Ошибка парсинга JSON-LD: {e}")
        else:
            logger.warning("  JSON-LD не найден")

        # 2. Если описание нет в JSON-LD, ищем в HTML
        if 'description' not in details:
            # Ищем описание в специальных блоках
            for desc_class in ['book-description', 'description', 'bookDetails', 'detail-text']:
                desc_elem = soup.find(class_=desc_class)
                if desc_elem:
                    desc_text = desc_elem.get_text(strip=True)
                    if len(desc_text) > 50:
                        details['description'] = desc_text
                        break
            
            # Если не нашли по классу, ищем по заголовку "Описание"
            if 'description' not in details:
                desc_header = soup.find(string=re.compile(r'^Описание$|^Description$', re.IGNORECASE))
                if desc_header:
                    desc_block = desc_header.find_next_sibling(['div', 'p'])
                    if desc_block:
                        details['description'] = desc_block.get_text(strip=True)
        
        # Извлекаем метаданные из структурированных блоков
        metadata_elements = soup.select('.bookProperty, .book-info-row, .detail-row, [class*="property"], [class*="info"]')
        
        for elem in metadata_elements:
            label_elem = elem.find(class_=re.compile(r'label|header|title', re.IGNORECASE))
            value_elem = elem.find(class_=re.compile(r'value|text|content', re.IGNORECASE))
            
            if not label_elem or not value_elem:
                spans = elem.find_all('span')
                if len(spans) >= 2:
                    label_elem = spans[0]
                    value_elem = spans[1]
            
            if label_elem and value_elem:
                label_text = label_elem.get_text(strip=True).lower()
                value_text = value_elem.get_text(strip=True)
                
                if not value_text or len(value_text) < 2:
                    continue
                
                if re.search(r'isbn.*10|isbn-10', label_text):
                    details['isbn_10'] = value_text.replace('-', '').replace(' ', '')
                elif re.search(r'isbn.*13|isbn-13', label_text):
                    details['isbn_13'] = value_text.replace('-', '').replace(' ', '')
                elif re.search(r'isbn', label_text):
                    details['isbn'] = value_text.replace('-', '').replace(' ', '')
                elif re.search(r'издатель|publisher', label_text):
                    details['publisher'] = value_text
                elif re.search(r'год|year', label_text):
                    year_match = re.search(r'\b(\d{4})\b', value_text)
                    if year_match:
                        details['year'] = year_match.group(1)
                elif re.search(r'язык|language', label_text):
                    details['language'] = value_text
                elif re.search(r'категор|category', label_text):
                    details['category'] = value_text
                elif re.search(r'издание|edition', label_text):
                    details['edition'] = value_text
                elif re.search(r'формат|format', label_text):
                    details['file_format'] = value_text
                elif re.search(r'размер|size', label_text):
                    details['file_size'] = value_text
                elif re.search(r'страниц|page', label_text):
                    pages_match = re.search(r'\d+', value_text)
                    if pages_match:
                        details['pages'] = int(pages_match.group())
        
        # Ищем теги
        tags = []
        for tag_container in soup.select('.tags-list, .book-tags, [class*="tags"]'):
            for tag_link in tag_container.find_all('a'):
                tag_text = tag_link.get_text(strip=True)
                if tag_text and len(tag_text) > 1:
                    tags.append(tag_text)
        if tags:
            details['tags'] = tags
        
        # Ищем ключевые слова
        keywords_header = soup.find(string=re.compile(r'ключев|keyword', re.IGNORECASE))
        if keywords_header:
            keywords_container = keywords_header.find_next_sibling(['div', 'p', 'span'])
            if keywords_container:
                keywords_text = keywords_container.get_text(strip=True)
                details['keywords'] = [k.strip() for k in re.split(r'[,;]', keywords_text) if k.strip()]
        
        # Ищем IPFS CID
        ipfs_label = soup.find(string=re.compile(r'IPFS|CID', re.IGNORECASE))
        if ipfs_label:
            parent = ipfs_label.parent
            if parent:
                cid_match = re.search(r'(baf[a-z0-9]{50,}|Qm[a-zA-Z0-9]{40,})', parent.parent.get_text())
                if cid_match:
                    details['ipfs_cid'] = cid_match.group(1)
        
        # Обычная задержка после успешного запроса
        time.sleep(delay)
        
        logger.info(f"  Найдено доп. данных: {len(details)} полей: {list(details.keys())}")
        return details, status_code
        
    except Exception as e:
        logger.error(f"  Ошибка: {e}")
        return None, 0


def generate_update_sql(db_path: Path) -> str:
    """Генерирует SQL для обновления основной БД из БД обогащения"""
    enrich_conn = sqlite3.connect(str(db_path))
    enrich_conn.row_factory = sqlite3.Row
    
    cursor = enrich_conn.execute("""
        SELECT * FROM enrichment_results 
        WHERE search_status = 'success' AND zlib_title IS NOT NULL
    """)
    
    sql_updates = []
    
    for row in cursor.fetchall():
        book_id = row['book_id']
        updates = []
        
        # Обновляем год
        year = row['zlib_year']
        if year and 1000 < year < 2100:
            updates.append(f"year = {year}")
        
        # Обновляем ISBN
        isbn = row['zlib_isbn'] or row['detail_isbn_13'] or row['detail_isbn_10']
        if isbn:
            isbn_clean = isbn.replace('-', '').replace(' ', '')
            updates.append(f"isbn = '{isbn_clean}'")
        
        # Обновляем описание
        description = row['detail_description']
        if description:
            desc_escaped = description.replace("'", "''")
            updates.append(f"description = '{desc_escaped}'")
        
        # Обновляем издателя
        publisher = row['zlib_publisher'] or row.get('detail_publisher')
        if publisher:
            updates.append(f"-- publisher = '{publisher}' (требует добавления в enum_publishers)")
        
        if updates:
            sql_updates.append(f"-- Книга #{book_id}: {row['original_title']}")
            sql_updates.append(f"UPDATE books SET {', '.join(updates)} WHERE id = {book_id};")
    
    enrich_conn.close()
    return '\n'.join(sql_updates)


def print_stats(db_path: Path):
    """Выводит статистику из БД обогащения"""
    conn = sqlite3.connect(str(db_path))
    cursor = conn.cursor()
    
    # Общая статистика
    cursor.execute("SELECT COUNT(*) FROM enrichment_results")
    total = cursor.fetchone()[0]
    
    cursor.execute("SELECT COUNT(*) FROM enrichment_results WHERE search_status = 'success'")
    success = cursor.fetchone()[0]
    
    cursor.execute("SELECT COUNT(*) FROM enrichment_results WHERE search_status = 'not_found'")
    not_found = cursor.fetchone()[0]
    
    cursor.execute("SELECT COUNT(*) FROM enrichment_results WHERE search_status = 'error'")
    errors = cursor.fetchone()[0]
    
    cursor.execute("SELECT COUNT(*) FROM enrichment_results WHERE zlib_title IS NOT NULL")
    found_books = cursor.fetchone()[0]
    
    cursor.execute("SELECT COUNT(*) FROM enrichment_results WHERE book_file IS NOT NULL AND book_file != ''")
    with_files = cursor.fetchone()[0]
    
    # Статистика по авторам
    cursor.execute("SELECT COUNT(*) FROM enrichment_results WHERE original_author IS NOT NULL AND original_author != ''")
    with_author = cursor.fetchone()[0]
    
    cursor.execute("SELECT COUNT(*) FROM enrichment_results WHERE author_match = 1")
    author_matched = cursor.fetchone()[0]
    
    cursor.execute("SELECT COUNT(*) FROM enrichment_results WHERE author_mismatch = 1")
    author_mismatched = cursor.fetchone()[0]
    
    cursor.execute("""
        SELECT AVG(CASE WHEN zlib_title IS NOT NULL THEN 1 ELSE 0 END) * 100 as pct
        FROM enrichment_results
    """)
    success_rate = cursor.fetchone()[0] or 0
    
    print("\n" + "=" * 60)
    print("📊 Статистика БД обогащения:")
    print(f"  Всего записей: {total}")
    print(f"  Успешно найдено: {found_books} ({success_rate:.1f}%)")
    print(f"  С книгами (book_file): {with_files}")
    print(f"  Не найдено: {not_found}")
    print(f"  Ошибки: {errors}")
    print("=" * 60)
    
    if with_author > 0:
        print(f"\n👥 Сверка авторов:")
        print(f"  С автором в БД: {with_author}")
        print(f"  ✅ Совпало: {author_matched}")
        print(f"  ⚠️ Не совпало: {author_mismatched}")
        if with_author > 0:
            match_rate = author_matched / with_author * 100
            print(f"  Процент совпадений: {match_rate:.1f}%")
    
    # Топ издателей
    cursor.execute("""
        SELECT zlib_publisher, COUNT(*) as cnt 
        FROM enrichment_results 
        WHERE zlib_publisher IS NOT NULL AND zlib_publisher != ''
        GROUP BY zlib_publisher 
        ORDER BY cnt DESC 
        LIMIT 10
    """)
    publishers = cursor.fetchall()
    if publishers:
        print("\n📚 Топ-10 издателей:")
        for pub, cnt in publishers:
            print(f"  {pub}: {cnt}")
    
    # Топ годов
    cursor.execute("""
        SELECT zlib_year, COUNT(*) as cnt 
        FROM enrichment_results 
        WHERE zlib_year IS NOT NULL AND zlib_year > 0
        GROUP BY zlib_year 
        ORDER BY cnt DESC 
        LIMIT 10
    """)
    years = cursor.fetchall()
    if years:
        print("\n📅 Топ-10 годов:")
        for year, cnt in years:
            print(f"  {year}: {cnt}")
    
    conn.close()


def main():
    parser = argparse.ArgumentParser(description='Обогащение метаданных книг из ru.z-lib.fm')
    parser.add_argument('--db', default='data/test6/library.db', help='Путь к основной БД')
    parser.add_argument('--enrich-db', default=str(ENRICHMENT_DB), help='Путь к БД обогащения')
    parser.add_argument('--limit', type=int, default=None, help='Лимит книг для обработки')
    parser.add_argument('--delay', type=float, default=None, help='Задержка между запросами (сек, по умолчанию: 1.0)')
    parser.add_argument('--dry-run', action='store_true', help='Тестовый режим без записи в БД')
    parser.add_argument('--update-sql', action='store_true', help='Генерировать SQL файл для обновления основной БД')
    parser.add_argument('--stats', action='store_true', help='Показать статистику из БД обогащения')
    parser.add_argument('--skip', type=int, default=0, help='Пропустить N книг с начала')
    parser.add_argument('--mysql', action='store_true', default=True, help='Искать в MySQL (flib/libgen) перед Z-Library (по умолчанию: включено)')
    parser.add_argument('--no-mysql', action='store_true', help='НЕ искать в MySQL (использовать только Z-Library)')
    args = parser.parse_args()
    
    delay = args.delay if args.delay is not None else NORMAL_DELAY
    
    logger.info("=" * 60)
    logger.info("Запуск обогащения метаданных книг")
    logger.info(f"Задержка: {delay} сек (rate limit: {RATE_LIMIT_DELAY} сек)")
    logger.info("=" * 60)
    
    # Режим статистики
    if args.stats:
        if os.path.exists(args.enrich_db):
            print_stats(args.enrich_db)
        else:
            logger.error(f"БД обогащения не найдена: {args.enrich_db}")
        return
    
    # Проверяем путь к основной БД
    if not os.path.exists(args.db):
        logger.error(f"Файл основной БД не найден: {args.db}")
        return
    
    # Инициализируем БД обогащения
    init_enrichment_db(args.enrich_db)
    
    # Определяем, использовать ли MySQL
    use_mysql = not args.no_mysql
    
    # Загружаем список уже обработанных файлов из БД обогащения
    processed_files = load_processed_files(args.enrich_db)
    logger.info(f"Уже обработано файлов: {len(processed_files)}")
    logger.info(f"Поиск в MySQL: {'✅ включён' if use_mysql else '❌ отключён'}")
    
    # Загружаем книги
    books = load_incomplete_books(args.db)
    
    # Фильтруем уже обработанные книги
    if processed_files:
        original_count = len(books)
        books = [b for b in books if not b.get('book_file') or b['book_file'] not in processed_files]
        skipped_count = original_count - len(books)
        if skipped_count > 0:
            logger.info(f"Пропущено уже обработанных книг: {skipped_count}")
    
    # Применяем лимит после фильтрации
    if args.limit:
        books = books[:args.limit]
        logger.info(f"Применён лимит: {args.limit} книг")

    # Пропускаем первые N книг
    if args.skip > 0:
        books = books[args.skip:]
        logger.info(f"Пропущено первых {args.skip} книг, осталось: {len(books)}")
    
    if not books:
        logger.info("Нет книг для обработки")
        return
    
    logger.info(f"Будет обработано книг: {len(books)}")

    # Счетчики
    stats = {
        'total': len(books),
        'found': 0,
        'not_found': 0,
        'errors': 0,
        'rate_limited': 0,
    }

    # Создаём прогресс-бар
    pbar = tqdm(
        books,
        desc="Обработка",
        unit="кн",
        bar_format="{desc}: {percentage:3.0f}%|{bar}| {n_fmt}/{total_fmt} [{elapsed}<{remaining}, {rate_fmt}{postfix}]",
        colour='green'
    )

    for book in pbar:
        book_id = book['id']
        title = book['title']
        book_file = book.get('book_file')

        # Обновляем описание прогресс-бара
        short_title = title[:50] + '...' if len(title) > 50 else title
        pbar.set_description(f"#{book_id}: {short_title}")
        
        if args.dry_run:
            logger.info(f"  [DRY RUN] Пропуск: {title}")
            pbar.set_postfix_str("DRY RUN")
            continue

        try:
            # Получаем ожидаемого автора из разных источников
            # Приоритет: authors (из book_authors) > author (прямое поле) > author_sort
            expected_author = book.get('authors') or book.get('author') or book.get('author_sort')

            # Шаг 1: Поиск в MySQL (flib → libgen) — если включено
            mysql_data = None
            if use_mysql:
                mysql_data = search_mysql(title)
            
            if mysql_data and mysql_data.get('description'):
                # Нашли описание в MySQL — используем его без запроса к Z-Library
                logger.info(f"  ✅ Найдено в MySQL с описанием, Z-Library пропущен")
                
                # Формируем search_data для совместимости
                search_data = {
                    'title': mysql_data.get('title'),
                    'author': mysql_data.get('author'),
                    'href': None,  # Нет ссылки на Z-Library
                    'isbn': '',
                    'publisher': mysql_data.get('publisher'),
                    'language': mysql_data.get('language'),
                    'year': mysql_data.get('year'),
                    'extension': mysql_data.get('extension'),
                    'filesize': str(mysql_data.get('filesize', '')),
                    'rating': 0.0,
                    'quality': 0.0,
                    'cover_url': '',
                }
                search_status_code = 200
                search_url = f"mysql:{mysql_data['source']}/{mysql_data.get('md5', '')}"
                
                # Описание и доп. данные из MySQL
                details_data = {
                    'description': mysql_data.get('description', ''),
                    'toc': mysql_data.get('toc', ''),
                    'year': mysql_data.get('year'),
                    'publisher': mysql_data.get('publisher'),
                    'language': mysql_data.get('language'),
                    'pages': mysql_data.get('pages'),
                }
                author_matched = None
                if expected_author and search_data.get('author'):
                    author_matched = authors_match(expected_author, search_data['author'])
                
                # Сохраняем
                save_to_db(
                    args.enrich_db, book_id, book_file, title,
                    search_data=search_data,
                    details_data=details_data,
                    search_url=search_url,
                    status='success',
                    response_code=200,
                    original_author=expected_author,
                    author_match=author_matched
                )
                pbar.set_postfix_str(f"✅ {mysql_data['source']}")
                stats['found'] += 1
                continue
            
            # Шаг 2: Поиск книги на Z-Library
            search_data, search_status_code = search_book_on_zlib(
                title,
                expected_author=expected_author,
                delay=delay
            )
            
            search_url = f"{BASE_URL}/s/{quote(title)}"

            if not search_data:
                logger.warning(f"  Книга не найдена")
                stats['not_found'] += 1
                pbar.set_postfix_str("❌ не найдено")

                # Сохраняем результат
                save_to_db(
                    args.enrich_db, book_id, book_file, title,
                    search_data=None, details_data=None,
                    search_url=search_url,
                    status='not_found',
                    response_code=search_status_code,
                    original_author=expected_author
                )
                continue

            stats['found'] += 1

            # Определяем, совпал ли автор
            author_matched = None
            if expected_author and search_data.get('author'):
                author_matched = authors_match(expected_author, search_data['author'])
                if author_matched:
                    logger.info(f"  ✅ Автор совпал: {expected_author} ↔ {search_data['author']}")
                else:
                    logger.warning(f"  ⚠️ Автор НЕ совпал: {expected_author} ↔ {search_data['author']}")

            # Шаг 2: Получение деталей книги
            details_data = None
            details_status_code = None

            if search_data.get('href'):
                details_data, details_status_code = get_book_details(search_data['href'], delay=delay)

            # Шаг 3: Сохранение в БД
            save_to_db(
                args.enrich_db, book_id, book_file, title,
                search_data=search_data,
                details_data=details_data,
                search_url=search_url,
                status='success',
                response_code=search_status_code,
                original_author=expected_author,
                author_match=author_matched
            )

            pbar.set_postfix_str("✅ сохранено")

        except Exception as e:
            logger.error(f"  ❌ Ошибка обработки: {e}", exc_info=True)
            stats['errors'] += 1
            pbar.set_postfix_str("❌ ошибка")

            if 'rate limit' in str(e).lower() or '429' in str(e):
                stats['rate_limited'] += 1

            # Сохраняем ошибку
            save_to_db(
                args.enrich_db, book_id, book_file, title,
                search_data=None, details_data=None,
                status='error',
                error=str(e),
                original_author=expected_author if 'expected_author' in dir() else None
            )

    # Сохраняем значения из прогресс-бара ДО закрытия
    total_time = pbar.format_dict.get('elapsed', 0) or 0
    n = pbar.n  # Количество обработанных
    
    pbar.close()
    
    # Рассчитываем скорость вручную
    rate_per_sec = n / total_time if total_time > 0 else 0
    remaining = 0  # Неизвестно, сколько ещё книг
    
    # Финальная статистика в консоль
    print()
    print("=" * 60)
    print("📊 Итоги:")
    print(f"  Всего обработано: {stats['total']}")
    print(f"  Найдено: {stats['found']}")
    print(f"  Не найдено: {stats['not_found']}")
    print(f"  Ошибки: {stats['errors']}")
    print(f"  Rate limit: {stats['rate_limited']}")
    if total_time > 0:
        mins = int(total_time // 60)
        secs = int(total_time % 60)
        print(f"  ⏱ Время: {mins}м {secs}с")
        rate_per_min = rate_per_sec * 60
        if rate_per_sec > 0:
            print(f"  🚀 Скорость: {rate_per_min:.1f} кн/мин ({rate_per_sec:.2f} кн/с)")
        if remaining and remaining > 0:
            rem_mins = int(remaining // 60)
            rem_secs = int(remaining % 60)
            print(f"  ⏳ Осталось примерно: {rem_mins}м {rem_secs}с")
    print(f"  БД обогащения: {args.enrich_db}")

    # Генерация SQL для обновления
    if args.update_sql and not args.dry_run:
        sql_content = generate_update_sql(args.enrich_db)
        if sql_content:
            sql_file = OUTPUT_DIR / 'update_main_db.sql'
            with open(sql_file, 'w', encoding='utf-8') as f:
                f.write("-- SQL скрипт для обновления основной БД из результатов обогащения\n")
                f.write(f"-- Дата: {datetime.now().isoformat()}\n\n")
                f.write(sql_content)
            print(f"\n💾 SQL файл сохранен: {sql_file}")

    # Выводим статистику из БД
    if not args.dry_run:
        print_stats(args.enrich_db)

    print("=" * 60)


if __name__ == '__main__':
    main()
