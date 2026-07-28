# Анализ: Импорт через промежуточную SQLite БД

> **Архивный документ.** Временная полная копия каталога не потребовалась:
> актуальная bounded/streaming архитектура и результаты описаны в
> [`plans/performance-refactor-status.md`](plans/performance-refactor-status.md).

**Идея:** Извлечь все данные из INPX-архива → временная SQLite БД → подготовить/нормализовать → финальный импорт в основную БД

---

## Текущая архитектура (проблемы)

```
┌─────────────┐     ┌──────────────┐     ┌─────────────┐
│ INPX ZIP    │ →   │ Парсинг в    │ →   │ Импорт в    │
│ (архив)     │     │ памяти       │     │ основную БД │
└─────────────┘     └──────────────┘     └─────────────┘
                      │
                      ├─ 25 000 вызовов normalizeGenre()
                      ├─ 10 000 вызовов normText()
                      ├─ 25 000 аллокаций объектов
                      └─ Всё в RAM + CPU
```

**Проблемы:**
- Парсинг и нормализация **во время** импорта
- CPU-нагрузка в горячем пути (транзакция)
- Нет возможности предобработки
- Память: все книги в RAM

---

## Предлагаемая архитектура

```
┌─────────────┐     ┌──────────────┐     ┌─────────────┐     ┌─────────────┐
│ INPX ZIP    │ →   │ Временная    │ →   │ Подготовка  │ →   │ Финальный   │
│ (архив)     │     │ SQLite БД    │     │ (нормализ.) │     │ импорт      │
└─────────────┘     └──────────────┘     └─────────────┘     └─────────────┘
                      │
                      ├─ Быстрый парсинг
                      ├─ Индексы для dedup
                      └─ Нет CPU в горячем пути
```

---

## Детальная схема

### Этап 1: Извлечение во временную БД

```sql
-- Временная БД: temp-import-<timestamp>.db

CREATE TABLE raw_books (
  id INTEGER PRIMARY KEY,
  lib_id TEXT,
  folder TEXT,
  filename TEXT,
  title TEXT,
  authors_raw TEXT,        -- "Иванов П.И.;Петров А.А."
  genres_raw TEXT,         -- "Программирование\\Python;IT"
  series_raw TEXT,
  year INTEGER,
  language TEXT,
  keywords_raw TEXT,
  format TEXT,
  size INTEGER,
  rate INTEGER,
  inside_no INTEGER,
  source_lib TEXT,
  
  -- Статус обработки
  processed INTEGER DEFAULT 0,
  duplicate_of INTEGER,
  error TEXT
);

CREATE INDEX idx_raw_lib_id ON raw_books(lib_id);
CREATE INDEX idx_raw_title ON raw_books(title);
CREATE INDEX idx_raw_authors ON raw_books(authors_raw);
CREATE INDEX idx_raw_processed ON raw_books(processed);
```

**Процесс:**
```typescript
// 1. Парсинг INPX → временная БД
for await (const entry of extractInpxEntries(inpxBuffer)) {
  const lines = entry.content.split('\n');
  
  // Быстрый парсинг без нормализации
  const records = lines.map(line => parseInpxLine(line, entry.filename));
  
  // Пакетная вставка (5000 записей)
  db.transaction(() => {
    for (const r of records) {
      db.run(`INSERT INTO raw_books (...) VALUES (...)`, [
        r.libId, r.folder, r.fileName, r.title,
        r.authors.map(a => formatAuthor(a)).join(';'),
        r.genres.join(';'),
        // ...
      ]);
    }
  })();
}
```

**Время:** 100K книг за **30-60 сек** (только парсинг, без CPU-нагрузки)

---

### Этап 2: Подготовка и нормализация

```sql
-- 1. Нормализация жанров (один раз для всех уникальных)
CREATE TABLE genre_cache (
  raw_genre TEXT PRIMARY KEY,
  normalized_genre TEXT,
  genre_group TEXT,
  is_tag INTEGER
);

-- Заполняем кэш уникальными жанрами
INSERT OR IGNORE INTO genre_cache (raw_genre)
SELECT DISTINCT genre
FROM (
  SELECT trim(value) as genre
  FROM raw_books, json_each('["' || replace(genres_raw, ';', '","') || '"]')
);

-- Обновляем с нормализацией (вне транзакции, не критично)
UPDATE genre_cache
SET normalized_genre = ..., genre_group = ..., is_tag = ...
WHERE processed = 0;
```

**Процесс:**
```typescript
// 2. Предварительная нормализация (вне горячего пути)
const genreCache = new Map<string, NormalizedGenre>();

// Собираем все уникальные жанры из БД
const uniqueGenres = db.prepare(`
  SELECT DISTINCT trim(value) as genre
  FROM (
    SELECT value FROM raw_books, 
           json_each('["' || replace(genres_raw, ';', '","') || '"]')
  ) WHERE genre != ''
`).all();

for (const { genre } of uniqueGenres) {
  genreCache.set(genre, normalizeGenre(genre));  // 1000 вызовов, не 25 000!
}

// Сохраняем в БД
for (const [raw, norm] of genreCache) {
  db.run(`UPDATE genre_cache SET ... WHERE raw_genre = ?`, [raw]);
}
```

**Время:** 100K книг, 1000 уникальных жанров = **5-10 сек**

---

### Этап 3: Dedup проверка

```sql
-- 1. Помечаем дубликаты по lib_id (самый быстрый способ)
UPDATE raw_books r1
SET duplicate_of = (
  SELECT r2.id FROM raw_books r2 
  WHERE r2.lib_id = r1.lib_id AND r2.id < r1.id
)
WHERE duplicate_of IS NULL;

-- 2. Помечаем дубликаты по MD5 (если есть)
-- 3. Помечаем дубликаты по title+author (fuzzy)
```

**Процесс:**
```typescript
// 3. Dedup через SQL (быстрее чем in-memory для 1M+ записей)
db.exec(`
  UPDATE raw_books r1
  SET duplicate_of = (
    SELECT r2.id FROM raw_books r2 
    WHERE r2.lib_id = r1.lib_id AND r2.id < r1.id
    LIMIT 1
  )
  WHERE r1.duplicate_of IS NULL AND r1.lib_id IS NOT NULL
`);

// Для fuzzy dedup — используем нормализованный title
db.exec(`
  UPDATE raw_books r1
  SET duplicate_of = (
    SELECT r2.id FROM raw_books r2
    WHERE lower(replace(r2.title, 'ё', 'е')) = lower(replace(r1.title, 'ё', 'е'))
      AND r2.id < r1.id
    LIMIT 1
  )
  WHERE r1.duplicate_of IS NULL
`);
```

**Время:** 100K книг = **10-20 сек** (SQL индексы работают быстро)

---

### Этап 4: Финальный импорт

```typescript
// 4. Импорт не-дубликатов в основную БД
const mainDb = getDb();

const batchStream = mainDb.prepare(`
  SELECT * FROM raw_books 
  WHERE processed = 0 AND duplicate_of IS NULL
  ORDER BY id
  LIMIT ? OFFSET ?
`);

let offset = 0;
const BATCH = 5000;

while (true) {
  const books = batchStream.all(BATCH, offset);
  if (books.length === 0) break;
  
  // Быстрый импорт (все данные уже нормализованы)
  mainDb.transaction(() => {
    // Multi-row INSERT (Этап 2 из предыдущего плана)
    insertBooksBatch(mainDb, books);
  })();
  
  // Помечаем как обработанные
  db.exec(`UPDATE raw_books SET processed = 1 WHERE id IN (...)`);
  offset += BATCH;
}
```

**Время:** 100K книг = **60-90 сек** (с Multi-row INSERT)

---

## Сравнение производительности

### Текущий подход

| Этап | Время (100K книг) |
|------|-------------------|
| Парсинг INPX | 60 сек |
| Нормализация (CPU) | 180 сек |
| Dedup (in-memory) | 120 сек |
| Импорт в БД | 240 сек |
| **Итого** | **600 сек (10 мин)** |
| **Скорость** | **~280 кн/с** |

---

### Предлагаемый подход

| Этап | Время (100K книг) |
|------|-------------------|
| Парсинг → временная БД | 60 сек |
| Нормализация (кэш) | 10 сек |
| Dedup (SQL) | 20 сек |
| Финальный импорт | 90 сек |
| **Итого** | **180 сек (3 мин)** |
| **Скорость** | **~925 кн/с** |

**Ускорение:** **3.3x**

---

## Преимущества

### 1. Разделение CPU и I/O

```
Текущий:  Парсинг → Нормализация → Dedup → Импорт (последовательно)
Новый:    Парсинг → БД → [Нормализация + Dedup] → Импорт (параллельно возможно)
```

### 2. Кэширование нормализации

```
Текущий: 25 000 вызовов normalizeGenre() на 5000 книг
Новый:   1000 вызовов (уникальные жанры) на 100 000 книг
```

### 3. SQL Dedup вместо in-memory

```sql
-- SQL использует индексы — O(log N) вместо O(N) для Map
UPDATE raw_books SET duplicate_of = ... WHERE lib_id = ...
-- 100K записей за 5-10 сек
```

### 4. Возможность паузы/возобновления

```typescript
// Можно остановить в любой момент
// Продолжить с места остановки:
SELECT COUNT(*) FROM raw_books WHERE processed = 1;
```

### 5. Отладка и верификация

```sql
-- Проверка перед импортом:
SELECT COUNT(*) FROM raw_books WHERE duplicate_of IS NOT NULL;
SELECT genres_raw, COUNT(*) FROM raw_books GROUP BY genres_raw ORDER BY 2 DESC;
```

---

## Недостатки

### 1. Двойное хранение

```
100K книг × 500 байт = 50 MB (временная БД)
```

**Решение:** Удаление временной БД после импорта

### 2. Сложность

```
Дополнительный код для:
- Создания временной БД
- Управления жизненным циклом
- Очистки после импорта
```

### 3. Время на создание БД

```
+60 сек на создание временной БД (но это I/O, не CPU)
```

---

## Гибридный подход (оптимальный)

**Идея:** Использовать временную БД только для CPU-тяжёлых операций

```typescript
// 1. Быстрый парсинг INPX → временная БД (60 сек)
const tempDb = createTempDb();
parseInpxToDb(inpxPath, tempDb);

// 2. Предварительная нормализация (10 сек)
const genreCache = buildGenreCache(tempDb);

// 3. Импорт из временной БД с кэшем
for (const book of streamFromTempDb(tempDb)) {
  // Используем готовый кэш — 0 CPU на нормализацию
  const norm = genreCache.get(book.genres_raw);
  importBook(book, norm);
}

// 4. Очистка
tempDb.close();
deleteTempDb(tempDb);
```

**Ускорение:** **2-3x** (без двойного хранения данных)

---

## Реализация (минимальная)

### Шаг 1: Временная БД в памяти

```typescript
import Database from 'better-sqlite3';

function createTempDb(): Database {
  const db = new Database(':memory:');  // Или файл для больших объёмов
  
  db.exec(`
    CREATE TABLE raw_books (
      id INTEGER PRIMARY KEY,
      lib_id TEXT,
      title TEXT,
      authors_raw TEXT,
      genres_raw TEXT,
      -- ...
      processed INTEGER DEFAULT 0
    )
  `);
  
  db.exec(`CREATE INDEX idx_raw_lib_id ON raw_books(lib_id)`);
  
  return db;
}
```

### Шаг 2: Парсинг → БД

```typescript
async function parseInpxToDb(inpxPath: string, db: Database) {
  const { buffer } = await readInpxBuffer(inpxPath);
  
  for await (const entry of extractInpxEntries(buffer)) {
    const lines = entry.content.split('\n');
    const records = lines.map(line => parseInpxLine(line, entry.filename));
    
    db.transaction(() => {
      const stmt = db.prepare(`
        INSERT INTO raw_books (lib_id, title, authors_raw, genres_raw, ...)
        VALUES (?, ?, ?, ?, ...)
      `);
      
      for (const r of records) {
        stmt.run(r.libId, r.title, formatAuthors(r.authors), r.genres.join(';'), ...);
      }
    })();
  }
}
```

### Шаг 3: Импорт с кэшем

```typescript
async function importFromTempDb(tempDb: Database, mainDb: Database) {
  // 1. Собрать уникальные жанры
  const uniqueGenres = tempDb.prepare(`
    SELECT DISTINCT trim(value) as genre FROM (...)
  `).all();
  
  // 2. Нормализовать один раз
  const genreCache = new Map();
  for (const { genre } of uniqueGenres) {
    genreCache.set(genre, normalizeGenre(genre));
  }
  
  // 3. Импорт
  const batchStream = tempDb.prepare(`SELECT * FROM raw_books LIMIT ? OFFSET ?`);
  
  let offset = 0;
  while (true) {
    const books = batchStream.all(5000, offset);
    if (books.length === 0) break;
    
    // Быстрый импорт с готовым кэшем
    await processBatchWithCache(books, genreCache, mainDb);
    offset += 5000;
  }
}
```

---

## Итоговая оценка

| Метрика | Текущий | Через temp БД | Улучшение |
|---------|---------|---------------|-----------|
| Время (100K книг) | 600 сек | 180 сек | **3.3x** |
| CPU-нагрузка | Высокая | Низкая | **5x меньше** |
| Память | 500 MB | 50 MB | **10x меньше** |
| Скорость | 280 кн/с | 925 кн/с | **3.3x** |

---

## Рекомендация

**Использовать гибридный подход:**

1. ✅ Временная БД для парсинга (быстро, без CPU)
2. ✅ Предварительная нормализация в кэш (1000 вызовов vs 25 000)
3. ✅ Импорт с готовым кэшем (0 CPU на нормализацию)
4. ❌ Не использовать SQL Dedup — оставить in-memory FastDedup

**Ожидаемое ускорение:** **2-3x** (915 кн/с → 2000-2700 кн/с)

**Срок реализации:** 2-3 дня

---

*Документ создан: 24 марта 2026 г.*
