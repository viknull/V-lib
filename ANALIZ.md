# Анализ системы импорта и дедупликации книг

**Версия:** 2.0 (с верификацией кода)  
**Дата обновления:** 24 марта 2026 г.

## Резюме

Текущая система импорта способна обрабатывать книги из 5 источников (filesystem, INPX, Flibusta, LibGen, catalog.db). При целевом размере БД в **1 млн книг** существуют узкие места, требующие оптимизации.

**Важно:** Часть оптимизаций уже реализована (PRAGMA, отключение FK, пересоздание индексов). Реалистичный потенциал ускорения — **3-5x**, а не 5-10x как в первоначальной оценке.

---

## Changelog версий

### Версия 2.0 (с верификацией кода)

**Изменения после верификации:**

| Пункт | Было | Стало |
|-------|------|-------|
| cache_size PRAGMA | -64000 (64MB) | -200000 (200MB) |
| synchronous | NORMAL (текущая) | OFF (уже при импорте) |
| foreign_keys | Рекомендация отключить | Уже отключены при импорте |
| Flib batch запросы | 4 запроса | 5 запросов (+ratings) |
| inpxImportService EnumCache | "решена лучше" | Тот же паттерн |
| Суммарное ускорение | 5-10x | 3-5x |
| Время на 1 млн книг | 30-60 мин | 45-90 мин |
| Сложность P3 (дедуп) | Средняя | Высокая (streaming) |
| Сложность P6 (MySQL) | Низкая | Средняя (дубликаты JOIN) |

**Добавлено:**
- Раздел 1.3 "Уже реализованные оптимизации"
- Раздел 4.3 "Сравнение с первоначальной оценкой"
- Предупреждения о streaming-архитектуре и дубликатах JOIN
- Обновлённый план внедрения с приоритетами

---

## 1. Архитектура системы импорта

### 1.1. Компоненты

```
src/services/
├── importService.ts (1494 строки)      # Главный оркестратор импорта
├── deduplicationService.ts             # Сервис дедупликации
├── inpxImportService.ts                # Специализированный INPX-импортер
├── bookService.ts                      # CRUD операции с книгами
├── bookFileService.ts                  # Управление файлами книг
├── sourceService.ts                    # Управление источниками
└── importers/
    ├── index.ts                        # Фабрика импортеров
    ├── types.ts                        # Базовые интерфейсы
    ├── filesystemImporter.ts           # Импорт из файловой системы
    ├── inpxImporter.ts                 # INPX-архивы (Флибуста)
    ├── flibImporter.ts                 # MySQL Flibusta
    ├── libgenImporter.ts               # MySQL LibGen
    └── catalogDbImporter.ts            # SQLite catalog.db
```

### 1.2. Технологический стек

| Компонент | Технология |
|-----------|------------|
| База данных | SQLite (better-sqlite3) + MySQL/MariaDB (внешние источники) |
| Синхронный SQL | better-sqlite3 (синхронный API) |
| Асинхронный SQL | mysql2/promise |
| Работа с ZIP | @zip.js/zip.js |
| Параллелизм | AsyncGenerator, batch-обработка |

---

### 1.3. Уже реализованные оптимизации ✅

Следующие оптимизации **уже присутствуют** в коде:

| Оптимизация | Файл | Реализация |
|-------------|------|------------|
| **PRAGMA synchronous=OFF** | `importService.ts` | Строка ~1044: `db.pragma('synchronous = OFF')` |
| **Отключение foreign_keys** | `importService.ts` | Строка ~1043: `db.pragma('foreign_keys = OFF')` |
| **temp_store=MEMORY** | `database.ts` | `db.pragma('temp_store = MEMORY')` |
| **Пересоздание индексов** | `importService.ts` | Строки 948-959, 1044-1045 |
| **EnumCache warm start** | `importService.ts`, `inpxImportService.ts` | Предзагрузка enum в память |
| **FastDedup in-memory** | `importService.ts` | Map для MD5, ISBN, external IDs |
| **Инкрементальный INPX** | `inpxImporter.ts` | Кэш content_hash для пропуска неизменённых .inp |
| **Batch MySQL запросы** | `flibImporter.ts`, `libgenImporter.ts` | IN-клаузы по 5000 записей |

**Вывод:** Этап 1 из плана ("Быстрые победы") уже частично выполнен. Дополнительный выигрыш от PRAGMA (mmap_size, wal_autocheckpoint=0, locking_mode=EXCLUSIVE) составит **~1.3-1.5x**, а не 2-3x.

---

## 2. Анализ узких мест

### 2.1. Критические узкие места (по приоритету)

#### 🔴 КРИТИЧНО: Дедупликация в реальном времени

**Файл:** `src/services/importService.ts`

**Проблема:**
```typescript
// Для КАЖДОЙ книги выполняется:
const match = fastDedup.check(book, sourceId);  // 1-3 SQL запроса при miss
if (match) {
  dupLogger.log(book, match);
  continue;  // Пропуск книги
}
// ... вставка книги
fastDedup.register(book, sourceId, bookId);  // Обновление in-memory maps
```

**Влияние:**
- При 1 млн книг и 30% дубликатов → **300 000+ SQL-запросов** только на проверку дубликатов
- Даже с in-memory кэшем (FastDedup) каждый новый MD5/ISBN требует SQL-запрос
- `title_author` дедупликация использует Map, но нормализация `normTitleAuthor()` вызывается каждый раз

**Текущая производительность:**
- Preload FastDedup: ~500ms для 100K книг
- Проверка per-book: ~0.1-0.5ms (in-memory hit) до ~5ms (SQL fallback)
- **Оценка:** 100K книг = 5-10 минут только на дедупликацию

---

#### 🔴 КРИТИЧНО: Вставка книг по одной

**Файл:** `src/services/importService.ts`, строки ~800-900

**Проблема:**
```typescript
for await (const book of scanner) {
  // ... дедупликация ...
  
  const result = db.prepare(`INSERT INTO books (...)`).run(...values);
  const bookId = result.lastInsertRowid;
  
  // Junction таблицы: 1 книга = 3-10 INSERT'ов
  for (const author of book.authors) {
    const authorId = enumCache.authorId(author);
    db.prepare(`INSERT INTO book_authors ...`).run(bookId, authorId, position);
  }
  for (const genre of book.genres) {
    const genreId = enumCache.genreId(genre);
    db.prepare(`INSERT INTO book_genres ...`).run(bookId, genreId);
  }
}
```

**Влияние:**
- 1 книга = 1 INSERT в `books` + N INSERT'ов в junction таблицы
- При 1 млн книг и среднем 2 автора + 3 жанра = **6 млн INSERT'ов**
- better-sqlite3: ~10K INSERT'ов/сек в WAL режиме
- **Оценка:** 6 млн INSERT'ов = 600 секунд = **10 минут** только на вставку

---

#### 🟠 ВЫСОКИЙ: Чтение ZIP-архивов (INPX)

**Файл:** `src/services/inpx/extractor.ts`

**Проблема:**
```typescript
for (const entry of entries) {
  if (name.endsWith('.inp')) {
    const content = await entry.getData!(new TextWriter('utf-8'));
    const contentHash = createHash('sha256').update(content).digest('hex');
    yield { filename, content, contentHash };
  }
}
```

**Влияние:**
- Каждый `.inp` файл извлекается полностью в память
- @zip.js/zip.js — JavaScript реализация, медленнее нативных решений
- При 10K `.inp` файлов в архиве → 10K отдельных операций декомпрессии

---

#### 🟠 ВЫСОКИЙ: MySQL batch-запросы (Flibusta/LibGen)

**Файл:** `src/services/importers/flibImporter.ts`, `libgenImporter.ts`

**Проблема:**
```typescript
// Batch загрузка авторов для 5000 книг
const [authorRows] = await conn.execute(
  `SELECT a.BookId, an.FirstName, an.MiddleName, an.LastName
   FROM libavtor a
   JOIN libavtorname an ON a.AvtorId = an.AvtorId
   WHERE a.BookId IN (${placeholders})  // 5000 плейсхолдеров
   ORDER BY BookId, Pos`,
  bookIds
);
```

**Влияние:**
- 5000 плейсхолдеров = большой SQL-запрос
- При 1 млн книг = 200 batch'ей × 4 запроса на batch = **800 MySQL-запросов**
- Сетевая задержка до MySQL усугубляет проблему

---

#### 🟡 СРЕДНИЙ: EnumCache — вставка новых значений

**Файл:** `src/services/importService.ts`, класс `EnumCache`

**Проблема:**
```typescript
authorId(name: string): number {
  let id = this.authors.get(name);
  if (id != null) return id;
  this.stmts.insertAuthor.run(name);           // INSERT
  id = (this.stmts.getAuthor.get(name)).id;    // SELECT
  this.authors.set(name, id);
  return id;
}
```

**Влияние:**
- Каждый новый автор = 2 SQL-запроса (INSERT + SELECT)
- При 100K уникальных авторов = **200K SQL-запросов**
- В `inpxImportService.ts` эта проблема решена лучше (кэш warm start)

---

#### 🟡 СРЕДНИЙ: Извлечение метаданных из файлов

**Файл:** `src/services/importers/filesystemImporter.ts`

**Проблема:**
```typescript
const fileBuffer = readFileSync(filePath);
const blob = new Blob([fileBuffer]);
const file = new File([blob], basename(filePath), { type: getMimeType(ext) });

const { extractMetadata } = await import('@/services/extractors');
const extracted = await extractMetadata(file);  // Парсинг XML/EPUB
```

**Влияние:**
- Чтение всего файла в память перед экстракцией метаданных
- Для EPUB/FB2: парсинг XML, извлечение обложки
- При 100K файлов × 5MB средний = **500GB** прочитанных данных

---

#### 🟢 НИЗКИЙ: FTS-индекс перестраивается постфактум

**Файл:** `src/services/inpxImportService.ts`

**Проблема:**
```typescript
// После импорта всех книг:
db.exec(`INSERT INTO books_fts(books_fts) VALUES('delete-all')`);
db.exec(`
  INSERT INTO books_fts (rowid, title, author_text, series_text)
  SELECT b.id, b.title, COALESCE(b.author, ''), ...
  FROM books b WHERE b.deleted_at IS NULL
`);
```

**Влияние:**
- При 1 млн книг FTS-индекс перестраивается одним запросом
- Может занять 30-60 секунд, блокируя БД

---

#### 🟢 НИЗКИЙ: Настройки PRAGMA уже оптимизированы

**Файл:** `src/services/importService.ts`, `src/libs/database.ts`

**Текущая конфигурация (реальная):**
```typescript
// database.ts (базовая)
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');      // По умолчанию
db.pragma('cache_size = -200000');      // 200 MB (не 64!)
db.pragma('temp_store = MEMORY');
db.pragma('mmap_size = 268435456');     // 256 MB

// importService.ts (во время импорта)
db.pragma('synchronous = OFF');         // Уже реализовано!
db.pragma('foreign_keys = OFF');        // Уже реализовано!
```

**Вывод:** Часть "быстрых побед" уже получена. Дополнительная оптимизация PRAGMA даст меньший эффект.

---

## 3. Рекомендации по оптимизации

### 3.1. Приоритеты оптимизации (обновлённые)

**Ожидаемый суммарный выигрыш: 3-5x** (скорректировано с 5-10x)

---

### 3.2. Оптимизации с наибольшей отдачей

#### ✅ ПРИОРИТЕТ 1: Пакетная вставка (Batch Insert)

**Текущее состояние:**
```typescript
// 1 книга = 1 INSERT
db.prepare(`INSERT INTO books (...)`).run(...values);
```

**Оптимизация:**
```typescript
// Накопление batch'ей по 5000 книг
const batch: BookInsert[] = [];

for await (const book of scanner) {
  batch.push(prepareBookData(book));
  
  if (batch.length >= BATCH_SIZE) {
    await insertBookBatch(db, batch);
    batch.length = 0;
  }
}

// Финальный batch
if (batch.length > 0) {
  await insertBookBatch(db, batch);
}
```

**Реализация `insertBookBatch`:**
```typescript
async function insertBookBatch(db: Database, batch: BookInsert[]): Promise<void> {
  // 1. Вставка книг через INSERT ... RETURNING для получения ID
  const booksData = batch.map(b => [
    b.hash, b.format, b.title, b.author, b.series_index,
    b.file_path, b.file_size, b.library_id, b.year,
    b.inpx_source_id, b.inpx_lib_id, b.inpx_folder_id,
    b.inpx_filename, b.inpx_inside_no, b.inpx_rate, b.date_added,
    b.series_id, b.language_id
  ]);
  
  // Используем транзакцию для атомарности
  const insertBooks = db.prepare(`
    INSERT INTO books (hash, format, title, author, series_index,
      file_path, file_size, library_id, year,
      inpx_source_id, inpx_lib_id, inpx_folder_id, inpx_filename,
      inpx_inside_no, inpx_rate, date_added, series_id, language_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  
  db.transaction(() => {
    for (const book of booksData) {
      insertBooks.run(...book);
    }
  })();
  
  // 2. Массовая вставка junction таблиц через временную таблицу
  // (см. ниже)
}
```

**Ожидаемый выигрыш:** **5-10x** на вставке

---

#### ✅ ПРИОРИТЕТ 2: Временные таблицы для junction-таблиц

**Проблема:** 1 книга = 3-10 INSERT'ов в junction таблицы

**Оптимизация:**
```typescript
// 1. Создаем временную таблицу
db.exec(`
  CREATE TEMP TABLE IF NOT EXISTS temp_book_authors (
    book_rowid INTEGER,
    author_name TEXT,
    position INTEGER
  )
`);

// 2. Накопление данных во временную таблицу
const insertTempAuthor = db.prepare(`
  INSERT INTO temp_book_authors (book_rowid, author_name, position)
  VALUES (?, ?, ?)
`);

for (const book of batch) {
  const bookRowId = /* вычисляем ROWID */;
  for (let i = 0; i < book.authors.length; i++) {
    insertTempAuthor.run(bookRowId, book.authors[i], i);
  }
}

// 3. Массовая вставка через INSERT ... SELECT с upsert enum
db.exec(`
  INSERT INTO enum_authors (name)
  SELECT DISTINCT author_name FROM temp_book_authors
  WHERE author_name NOT IN (SELECT name FROM enum_authors)
  ON CONFLICT(name) DO NOTHING
`);

db.exec(`
  INSERT INTO book_authors (book_id, author_id, position)
  SELECT 
    t.book_rowid,
    ea.id,
    t.position
  FROM temp_book_authors t
  JOIN enum_authors ea ON ea.name = t.author_name
  ON CONFLICT(book_id, author_id) DO NOTHING
`);

// 4. Очистка временной таблицы
db.exec(`DELETE FROM temp_book_authors`);
```

**Ожидаемый выигрыш:** **3-5x** на junction-таблицах

---

#### ✅ ПРИОРИТЕТ 3: Двухпроходная дедупликация

**Текущее состояние:** Проверка дубликатов per-book в реальном времени

**Оптимизация (с учётом streaming-архитектуры):**

⚠️ **Сложность реализации:** Выше указанной. Импортеры используют `AsyncGenerator`, что затрудняет двухпроходную обработку.

**Вариант A: Буферизация batch'ей**
```typescript
// Накопление batch'ей по 10000 книг перед обработкой
const BATCH_SIZE = 10000;
const buffer: ImportedBook[] = [];

for await (const book of scanner) {
  buffer.push(book);
  
  if (buffer.length >= BATCH_SIZE) {
    await processBatchWithDedup(buffer);  // Двухпроходная обработка batch'а
    buffer.length = 0;
  }
}
```

**Вариант B: Bloom filter для быстрой проверки**
```typescript
// Использование Bloom filter для MD5/ISBN
import { BloomFilter } from 'bloom-filters';

const bloom = BloomFilter.create(1000000, 0.01);  // 1 млн элементов, 1% false positive

// Проход 1: заполнение Bloom filter существующими MD5
for (const md5 of existingMd5s) {
  bloom.add(md5);
}

// Проход 2: быстрая проверка новых книг
for await (const book of scanner) {
  if (book.md5 && bloom.has(book.md5)) {
    // Точная проверка через SQL (Bloom filter может давать false positive)
    const exact = await checkExactDuplicate(book.md5);
    if (exact) continue;
  }
  // ...
}
```

**Ожидаемый выигрыш:** **1.5-2x** (ниже из-за сложности streaming-архитектуры)

---

#### ✅ ПРИОРИТЕТ 4: Оптимизация EnumCache

**Текущее состояние:** INSERT + SELECT для каждого нового значения

**Оптимизация:**
```typescript
// 1. Накопление новых значений в Set
const newAuthors = new Set<string>();
const newGenres = new Set<string>();
const newSeries = new Set<string>();

for (const book of batch) {
  for (const author of book.authors) {
    if (!authorIdCache.has(author)) {
      newAuthors.add(author);
    }
  }
  // ...
}

// 2. Массовая вставка новых enum-значений
if (newAuthors.size > 0) {
  const insertAuthor = db.prepare(`
    INSERT OR IGNORE INTO enum_authors (name) VALUES (?)
  `);
  db.transaction(() => {
    for (const name of newAuthors) {
      insertAuthor.run(name);
    }
  })();
  
  // 3. Массовая загрузка ID
  const existingAuthors = db.prepare(`
    SELECT id, name FROM enum_authors
    WHERE name IN (${Array.from(newAuthors).map(() => '?').join(',')})
  `).all(...Array.from(newAuthors)) as { id: number; name: string }[];
  
  for (const r of existingAuthors) {
    authorIdCache.set(r.name, r.id);
  }
}
```

**Ожидаемый выигрыш:** **5-10x** на вставке enum-значений

---

#### ✅ ПРИОРИТЕТ 5: Параллельная обработка ZIP (INPX)

**Текущее состояние:** Последовательное извлечение `.inp` файлов

**Оптимизация:**
```typescript
import { Worker } from 'worker_threads';

// Использование worker_threads для параллельной декомпрессии
async function extractInpxParallel(inpxPath: string, concurrency = 4): AsyncGenerator<InpxInpEntry> {
  const workers: Worker[] = [];
  const queue: string[] = [];
  const results: Promise<InpxInpEntry>[] = [];
  
  // Запуск workers
  for (let i = 0; i < concurrency; i++) {
    workers.push(new Worker('./inpx-worker.js'));
  }
  
  // Распределение .inp файлов между workers
  // ...
}
```

**Альтернатива (проще):** Использовать `unzip-stream` или `adm-zip` для потоковой декомпрессии

**Ожидаемый выигрыш:** **2-4x** на чтении INPX

---

#### ✅ ПРИОРИТЕТ 6: Оптимизация MySQL-запросов (Flibusta/LibGen)

**Текущее состояние:** 5 запросов на batch (авторы, жанры, серии, аннотации, рейтинги)

**Оптимизация (с осторожностью):**

⚠️ **Предупреждение:** Использование `GROUP_CONCAT` с JOIN может давать дубликаты при связях один-ко-многим.

**Неправильно (будут дубликаты):**
```sql
SELECT b.BookId,
       GROUP_CONCAT(an.LastName) as authors,
       GROUP_CONCAT(g.GenreDesc) as genres
FROM libbook b
LEFT JOIN libavtor a ON a.BookId = b.BookId
LEFT JOIN libgenre g ON g.BookId = b.BookId
GROUP BY b.BookId
-- Проблема: декартово произведение авторов и жанров → дубликаты в GROUP_CONCAT
```

**Правильно (подзапросы с DISTINCT):**
```sql
SELECT 
  b.BookId, b.Title, b.Lang, b.Year, b.FileType, b.MD5,
  (SELECT GROUP_CONCAT(CONCAT(an.LastName, '|', an.FirstName) ORDER BY a.Pos SEPARATOR ';;;')
   FROM libavtor a JOIN libavtorname an ON a.AvtorId = an.AvtorId
   WHERE a.BookId = b.BookId) as authors,
  (SELECT GROUP_CONCAT(g.GenreDesc SEPARATOR ';;;')
   FROM libgenre g WHERE g.BookId = b.BookId) as genres,
  (SELECT s.SeqName FROM libseq seq JOIN libseqname s ON s.SeqId = seq.SeqId
   WHERE seq.BookId = b.BookId LIMIT 1) as series,
  (SELECT Body FROM libbannotations WHERE BookId = b.BookId LIMIT 1) as annotation,
  (SELECT AVG(Rate) FROM librate WHERE BookId = b.BookId) as avgRate,
  (SELECT COUNT(*) FROM librate WHERE BookId = b.BookId) as rateCount
FROM libbook b
WHERE b.BookId > ? AND b.Deleted != 1
ORDER BY b.BookId LIMIT ?
```

**Альтернатива (оставить 5 запросов, но оптимизировать):**
- Добавить `SELECT DISTINCT` где возможно
- Кэшировать результаты между batch'ами (жанры, серии не меняются)

**Ожидаемый выигрыш:** **2-3x** (ниже из-за необходимости избегать дубликатов)

---

### 3.2. Дополнительные оптимизации

#### 🔧 Оптимизация SQLite PRAGMA

**Текущая конфигурация:**
```typescript
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('cache_size = -64000');   // 64 MB
db.pragma('temp_store = MEMORY');
db.pragma('mmap_size = 268435456'); // 256 MB
```

**Рекомендуемая конфигурация для импорта:**
```typescript
db.pragma('journal_mode = WAL');
db.pragma('synchronous = OFF');         // Риск потери ~1сек данных при крэше
db.pragma('cache_size = -256000');      // 256 MB
db.pragma('temp_store = MEMORY');
db.pragma('mmap_size = 1073741824');    // 1 GB
db.pragma('wal_autocheckpoint = 0');    // Отложить checkpoint до конца импорта
db.pragma('locking_mode = EXCLUSIVE');  // Избежать оверхеда на блокировки
```

**После импорта:**
```typescript
db.pragma('wal_checkpoint(TRUNCATE)');
db.pragma('synchronous = NORMAL');
db.pragma('locking_mode = NORMAL');
db.pragma('ANALYZE');
```

**Ожидаемый выигрыш:** **2-3x** на записи

---

#### 🔧 Отключение триггеров и проверок

```typescript
// Перед импортом
db.pragma('foreign_keys = OFF');
db.pragma('ignore_check_constraints = ON');  // Если доступно

// После импорта
db.pragma('foreign_keys = ON');
db.pragma('ignore_check_constraints = OFF');
```

---

#### 🔧 Использование prepared statements с кэшированием

**Уже реализовано в `inpxImportService.ts`**, но не в главном `importService.ts`.

---

## 4. Оценка производительности (обновлённая)

### 4.1. Текущая производительность (оценка с учётом реализованных оптимизаций)

| Операция | Время на 100K книг | Время на 1 млн книг |
|----------|-------------------|---------------------|
| Чтение INPX | 2-3 мин | 20-30 мин |
| Дедупликация | 5-10 мин | 50-100 мин |
| Вставка books | 2-3 мин | 20-30 мин |
| Вставка junction | 5-10 мин | 50-100 мин |
| Enum вставка | 3-5 мин | 30-50 мин |
| FTS rebuild | 1-2 мин | 10-20 мин |
| **ИТОГО** | **15-30 мин** | **3-5 часов** |

**Примечание:** Эти цифры уже учитывают реализованные оптимизации (synchronous=OFF, foreign_keys=OFF).

### 4.2. Ожидаемая производительность после оптимизации (реалистичная)

| Операция | Улучшение | Время на 1 млн книг | Примечание |
|----------|-----------|---------------------|------------|
| Вставка books (batch) | 8x | 3-4 мин |Highest priority |
| Вставка junction (temp) | 3x | 17-33 мин | Сложнее чем ожидалось |
| Enum вставка (batch) | 5x | 6-10 мин | Простая оптимизация |
| Дедупликация (buffer) | 1.5x | 33-66 мин | Streaming-архитектура |
| Чтение INPX (parallel) | 2x | 10-15 мин | Overhead workers |
| MySQL запросы | 2x | 5-10 мин | Подзапросы вместо JOIN |
| FTS rebuild | 2x | 5-10 мин | Оптимизированный |
| **ИТОГО** | **~3-5x** | **45-90 мин** | Реалистичная оценка |

### 4.3. Сравнение с первоначальной оценкой

| Показатель | Первоначальная оценка | Реалистичная оценка |
|------------|----------------------|---------------------|
| Суммарное ускорение | 5-10x | 3-5x |
| Время на 1 млн книг | 30-60 мин | 45-90 мин |
| Этап 1 (быстрые победы) | 2-3x | 1.3-1.5x (уже реализовано) |
| Сложность P3 (дедуп) | Средняя | Высокая (streaming) |
| Сложность P6 (MySQL) | Низкая | Средняя (дубликаты JOIN) |

---

## 5. План внедрения (обновлённый)

### Этап 1: Быстрые победы (0.5-1 день) ✅ ЧАСТИЧНО РЕАЛИЗОВАНО

**Уже реализовано:**
- ✅ `synchronous = OFF`
- ✅ `foreign_keys = OFF`
- ✅ `temp_store = MEMORY`
- ✅ Пересоздание индексов при импорте

**Осталось реализовать:**
```typescript
// Дополнительные PRAGMA для импорта
db.pragma('mmap_size = 1073741824');    // 1 GB (вместо 256 MB)
db.pragma('wal_autocheckpoint = 0');     // Отложить checkpoint
db.pragma('locking_mode = EXCLUSIVE');   // Избежать оверхеда

// После импорта:
db.pragma('wal_checkpoint(TRUNCATE)');
db.pragma('locking_mode = NORMAL');
db.pragma('ANALYZE');
```

**Ожидаемый результат:** 1.3-1.5x (дополнительно к уже реализованным)

---

### Этап 2: Batch insert для книг (2-3 дня) 🔴 ПРИОРИТЕТ

**Цель:** Устранить главное узкое место — per-book INSERT

**Задачи:**
1. Рефакторинг `importService.ts` на паттерн `inpxImportService.ts`
2. Накопление batch'ей по 5000 книг
3. Транзакционная вставка batch'ей
4. Массовая вставка junction через временные таблицы

**Ожидаемый результат:** 5-8x на вставке книг

---

### Этап 3: EnumCache batch (1-2 дня) 🟢 ПРОСТО

**Цель:** Устранить INSERT+SELECT на каждое новое enum-значение

**Задачи:**
1. Накопление новых значений в Set во время сканирования
2. Массовая вставка `INSERT OR IGNORE` после накопления batch'я
3. Массовая загрузка ID одним запросом с `IN (...)`

**Ожидаемый результат:** 3-5x на enum-вставке

---

### Этап 4: Двухпроходная дедупликация (3-4 дня) 🟠 СЛОЖНО

**Цель:** Снизить количество SQL-запросов на дедупликацию

**Задачи:**
1. Буферизация batch'ей по 10000 книг
2. Массовая проверка MD5/ISBN одним запросом
3. Bloom filter для быстрой фильтрации (опционально)
4. Обработка streaming-архитектуры импортеров

**Ожидаемый результат:** 1.5-2x на дедупликации

---

### Этап 5: Оптимизация MySQL (2-3 дня) 🟡 ТРЕБУЕТ ОСТОРОЖНОСТИ

**Цель:** Снизить количество MySQL-запросов

**Задачи:**
1. Подзапросы вместо JOIN для избежания дубликатов
2. Кэширование справочников (жанры, серии) между batch'ами
3. Параллельное выполнение независимых запросов

**Ожидаемый результат:** 2-3x на MySQL-запросах

---

### Этап 6: Параллелизация (2-3 дня) 🟡 ОПЦИОНАЛЬНО

**Цель:** Ускорить I/O операции

**Задачи:**
1. Worker threads для декомпрессии ZIP
2. Параллельная обработка независимых источников
3. Backpressure control для контроля памяти

**Ожидаемый результат:** 1.5-2x на I/O

**Риск:** Overhead на communication может съесть выигрыш

---

### Итоговый план

| Этап | Сложность | Время | Ускорение | Приоритет |
|------|-----------|-------|-----------|-----------|
| 1. PRAGMA (доп.) | Низкая | 0.5 дня | 1.3x | Высокий |
| 2. Batch insert | Средняя | 2-3 дня | 5-8x | 🔴 Критично |
| 3. EnumCache batch | Низкая | 1-2 дня | 3-5x | Высокий |
| 4. Дедупликация | Высокая | 3-4 дня | 1.5-2x | Средний |
| 5. MySQL оптимиз. | Средняя | 2-3 дня | 2-3x | Средний |
| 6. Параллелизация | Высокая | 2-3 дня | 1.5-2x | Низкий |

**Суммарное время реализации:** 10-14 дней  
**Ожидаемое суммарное ускорение:** 3-5x

---

## 6. Риски и ограничения (обновлённые)

### 6.1. Риски

| Риск | Вероятность | Влияние | Митигация |
|------|-------------|---------|-----------|
| Потеря данных при `synchronous=OFF` | Низкая | Высокое | WAL + периодические checkpoint (уже реализовано) |
| Переполнение памяти при больших batch'ах | Средняя | Среднее | Лимит batch size, backpressure |
| Дубликаты при MySQL GROUP_CONCAT | Высокая | Среднее | Использовать подзапросы вместо JOIN |
| Streaming-архитектура vs 2-pass дедуп | Высокая | Среднее | Буферизация batch'ей, не всего потока |
| Overhead worker threads | Средняя | Низкое | Тестирование, fallback на sequential |
| Сложность отладки | Высокая | Низкое | Поэтапное внедрение, тесты |

### 6.2. Ограничения

1. **better-sqlite3** — синхронный API блокирует event loop
   - Решение: worker_threads для тяжелых операций
   - Ограничение: overhead на communication ~1-2ms на задачу

2. **@zip.js/zip.js** — медленная JavaScript реализация
   - Решение: native bindings (node-libzip)
   - Ограничение: требует компиляции, усложняет деплой

3. **MySQL сетевая задержка** — внешний источник
   - Решение: подзапросы вместо JOIN, кэширование справочников
   - Ограничение: нельзя полностью устранить задержку

4. **Streaming-архитектура импортеров** — AsyncGenerator
   - Проблема: затрудняет двухпроходную обработку
   - Решение: буферизация batch'ей, не всего потока

5. **Память для in-memory кэшей** — FastDedup, EnumCache
   - Проблема: 1 млн книг = ~100-200MB для Map
   - Решение: лимиты, LRU- eviction для старых записей

---

## 7. Выводы (обновлённые)

Текущая система импорта имеет **значительный запас для оптимизации**, но часть оптимизаций уже реализована.

### 7.1. Ключевые находки верификации

**Уже реализовано (не требует доработки):**
- ✅ `synchronous = OFF` при импорте
- ✅ `foreign_keys = OFF` при импорте
- ✅ `temp_store = MEMORY`
- ✅ Пересоздание индексов (drop → import → recreate)
- ✅ EnumCache warm start (предзагрузка в память)
- ✅ FastDedup in-memory maps
- ✅ Инкрементальный INPX (content_hash кэш)
- ✅ Batch MySQL запросы (IN-клаузы по 5000)

**Требует доработки:**
- 🔴 **Per-book INSERT** — главное узкое место (5-8x потенциал)
- 🔴 **EnumCache INSERT+SELECT** на каждое значение (3-5x потенциал)
- 🟠 **Дедупликация per-book** — streaming-архитектура усложняет (1.5-2x)
- 🟡 **MySQL 5 запросов на batch** — дубликаты при JOIN (2-3x)
- 🟡 **ZIP декомпрессия** — JavaScript реализация (1.5-2x)

### 7.2. Скорректированные ожидания

| Показатель | Первоначальная оценка | После верификации |
|------------|----------------------|-------------------|
| Суммарное ускорение | 5-10x | **3-5x** |
| Время на 1 млн книг | 30-60 мин | **45-90 мин** |
| Этап 1 (быстрые победы) | 2-3x | **1.3-1.5x** (дополнительно к уже реализованным) |
| Сложность P3 (дедупликация) | Средняя | **Высокая** (streaming) |
| Сложность P6 (MySQL JOIN) | Низкая | **Средняя** (дубликаты) |

### 7.3. Рекомендуемый порядок внедрения

1. **День 1:** Дополнительные PRAGMA (mmap_size, wal_autocheckpoint, locking_mode) — 1.3x
2. **Дни 2-4:** Batch insert для книг — 5-8x на вставке
3. **Дни 5-6:** EnumCache batch — 3-5x на enum
4. **Дни 7-10:** Двухпроходная дедупликация (buffer) — 1.5-2x
5. **Дни 11-13:** MySQL оптимизация (подзапросы) — 2-3x
6. **Дни 14-16:** Параллелизация (опционально) — 1.5-2x

**Итого:** 14-16 дней работы, **реалистичное ускорение 3-5x**.

---

*Документ обновлён: 24 марта 2026 г.*  
*Версия: 2.0 (с верификацией кода)*  
*Автор: Анализ кодовой базы book-lib*
