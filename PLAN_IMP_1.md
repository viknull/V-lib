# План оптимизации импорта — Этап 1

> **Архивный документ.** Актуальная реализация, отклонения от этого проекта,
> измеренные результаты и regression-команды зафиксированы в
> [`plans/performance-refactor-status.md`](plans/performance-refactor-status.md).

**Версия:** 1.0  
**Дата:** 24 марта 2026 г.  
**Цель:** Ускорение импорта в **2-3x** за **1.5 дня** работы

---

## Резюме

Этап 1 фокусируется на **двух изменениях** с максимальным соотношением эффект/сложность:

| Действие | Сложность | Эффект | Срок |
|----------|-----------|--------|------|
| EnumCache batch | Низкая | 3-5x на enum-операциях | 1 день |
| +3 PRAGMA | Минимальная | 1.3-1.5x общий | 30 мин |
| **Суммарно** | | **~2-3x общий** | **1.5 дня** |

---

## Что НЕ делаем на этом этапе

| Оптимизация | Причина пропуска |
|-------------|------------------|
| **Двухпроходная дедупликация** | FastDedup уже preload'ит ключи в память, Map.get() = O(1). SQL fallback редок. Выигрыш ~1.1x не стоит усложнения архитектуры |
| **Batch INSERT для books** | Уже есть транзакция на 5000 книг. `stmt.run()` в транзакции = 1-5μs. Multi-row INSERT даст только 1.2-1.5x, не 5-10x |
| **Temp tables для junction** | Сложно и хрупко. Текущий `INSERT OR IGNORE` в транзакции достаточно быстр |

---

## Изменение 1: EnumCache → batch collect + bulk insert

### Проблема

**Текущий код** (`importService.ts`, строки 97-149):

```typescript
authorId(name: string): number {
  let id = this.authors.get(name);
  if (id != null) return id;
  
  // ❌ 2 SQL-запроса на каждый новый author/genre/series
  this.stmts.insertAuthor.run(name);           // INSERT
  id = (this.stmts.getAuthor.get(name)).id;    // SELECT
  this.authors.set(name, id);
  return id;
}
```

**Влияние:**
- При первом импорте 1 млн книг с ~150K уникальных авторов = **300K лишних SQL-запросов**
- Все запросы внутри транзакции → блокируют выполнение
- Это **~10-15%** от общего времени импорта

---

### Решение

**Алгоритм:**

```
┌─────────────────────────────────────────────────────────────┐
│  1. Сбор уникальных имён из batch'я                         │
│     - authors: Set<string>                                  │
│     - genres: Set<string>                                   │
│     - series: Set<string>                                   │
│     - tags: Set<string>                                     │
│     - languages: Set<string>                                │
│     - publishers: Set<string>                               │
│                                                             │
│  2. Bulk INSERT OR IGNORE (1 транзакция, 6 запросов)        │
│     INSERT OR IGNORE INTO enum_authors (name) VALUES        │
│       ('Автор 1'), ('Автор 2'), ...                         │
│                                                             │
│  3. Bulk SELECT для загрузки ID (1 запрос на тип)           │
│     SELECT id, name FROM enum_authors                       │
│     WHERE name IN ('Автор 1', 'Автор 2', ...)               │
│                                                             │
│  4. Обновление кэша в памяти                                │
│     for (const {id, name} of rows) cache.set(name, id)      │
│                                                             │
│  5. Process batch — теперь 0 SQL на enum lookup             │
└─────────────────────────────────────────────────────────────┘
```

---

### Реализация

#### Шаг 1.1: Добавить методы для batch-загрузки

**Файл:** `src/services/importService.ts`

**Добавить в класс `EnumCache`:**

```typescript
class EnumCache {
  // ... существующие поля ...

  /**
   * Bulk загрузка уникальных значений перед обработкой batch'я.
   * Возвращает true, если были новые значения (требуется reload ID).
   */
  collectUnique(batch: ImportedBook[]): {
    authors: string[];
    genres: string[];
    series: string[];
    tags: string[];
    languages: string[];
    publishers: string[];
  } {
    const authors = new Set<string>();
    const genres = new Set<string>();
    const series = new Set<string>();
    const tags = new Set<string>();
    const languages = new Set<string>();
    const publishers = new Set<string>();

    for (const book of batch) {
      if (book.authors) {
        for (const author of book.authors) {
          if (author && !this.authors.has(author)) {
            authors.add(author);
          }
        }
      }
      if (book.genres) {
        for (const genre of book.genres) {
          if (genre && !this.genres.has(genre)) {
            genres.add(genre);
          }
        }
      }
      if (book.series && !this.series.has(book.series)) {
        series.add(book.series);
      }
      if (book.keywords) {
        for (const tag of book.keywords) {
          if (tag && !this.tags.has(tag)) {
            tags.add(tag);
          }
        }
      }
      if (book.language && !this.languages.has(book.language)) {
        languages.add(book.language);
      }
      if (book.publisher && !this.publishers.has(book.publisher)) {
        publishers.add(book.publisher);
      }
    }

    return {
      authors: Array.from(authors),
      genres: Array.from(genres),
      series: Array.from(series),
      tags: Array.from(tags),
      languages: Array.from(languages),
      publishers: Array.from(publishers),
    };
  }

  /**
   * Bulk вставка новых enum-значений и загрузка их ID.
   * Вызывать ПОСЛЕ collectUnique(), ПЕРЕД обработкой batch'я.
   */
  bulkInsert(unique: {
    authors: string[];
    genres: string[];
    series: string[];
    tags: string[];
    languages: string[];
    publishers: string[];
  }): void {
    const db = getDb();

    // Helper для bulk insert
    const bulkInsertEnum = (table: string, column: string, values: string[], extraColumn?: string) => {
      if (values.length === 0) return;

      // INSERT OR IGNORE с batch'ем до 500 значений за раз
      const BATCH = 500;
      for (let i = 0; i < values.length; i += BATCH) {
        const batch = values.slice(i, i + BATCH);
        const placeholders = batch.map(() => extraColumn ? '(?, ?)' : '(?)').join(',');
        const stmt = db.prepare(
          `INSERT OR IGNORE INTO ${table} (${column}${extraColumn ? `, ${extraColumn}` : ''}) VALUES ${placeholders}`
        );
        
        if (extraColumn) {
          // Для genres передаём group_name (null для всех)
          const params = batch.flatMap(v => [v, null]);
          stmt.run(...params);
        } else {
          stmt.run(...batch);
        }
      }
    };

    // Helper для bulk load ID
    const bulkLoadIds = (table: string, column: string, values: string[], cache: Map<string, number>) => {
      if (values.length === 0) return;

      // SELECT с batch'ем до 1000 значений (лимит SQLite)
      const BATCH = 1000;
      for (let i = 0; i < values.length; i += BATCH) {
        const batch = values.slice(i, i + BATCH);
        const placeholders = batch.map(() => '?').join(',');
        const rows = db.prepare(
          `SELECT id, ${column} FROM ${table} WHERE ${column} IN (${placeholders})`
        ).all(...batch) as { id: number; [key: string]: string | number }[];

        for (const row of rows) {
          const name = row[column] as string;
          cache.set(name, row.id);
        }
      }
    };

    // 1. Bulk INSERT всех новых значений
    bulkInsertEnum('enum_authors', 'name', unique.authors);
    bulkInsertEnum('enum_genres', 'name', unique.genres, 'group_name');
    bulkInsertEnum('enum_series', 'name', unique.series);
    bulkInsertEnum('enum_tags', 'name', unique.tags);
    bulkInsertEnum('enum_languages', 'code', unique.languages);
    bulkInsertEnum('enum_publishers', 'name', unique.publishers);

    // 2. Bulk LOAD всех ID (теперь в кэше будут и новые, и старые)
    bulkLoadIds('enum_authors', 'name', unique.authors, this.authors);
    bulkLoadIds('enum_genres', 'name', unique.genres, this.genres);
    bulkLoadIds('enum_series', 'name', unique.series, this.series);
    bulkLoadIds('enum_tags', 'name', unique.tags, this.tags);
    bulkLoadIds('enum_languages', 'code', unique.languages, this.languages);
    bulkLoadIds('enum_publishers', 'name', unique.publishers, this.publishers);
  }

  // ... существующие методы authorId(), genreId() и т.д. ...
}
```

---

#### Шаг 1.2: Интеграция в процесс импорта

**Файл:** `src/services/importService.ts`

**Найти метод `_processBatch()` (строки ~1260-1483)**

**Добавить перед транзакцией:**

```typescript
private async _processBatch(
  batch: ImportedBook[],
  sourceId: number,
  libraryId: number,
  // ... параметры ...
): Promise<void> {
  const db = getDb();

  // ─── НОВОЕ: Bulk загрузка enum перед обработкой ───────────────────────────
  const t0Enum = Date.now();
  const unique = this.enumCache.collectUnique(batch);
  this.enumCache.bulkInsert(unique);
  const enumMs = Date.now() - t0Enum;
  
  if (enumMs > 100) {
    console.log(
      `[EnumCache] batch ${batch.length} books: ${unique.authors.length} authors, ` +
      `${unique.genres.length} genres, ${unique.series.length} series — ${enumMs}ms`
    );
  }
  // ───────────────────────────────────────────────────────────────────────────

  // Далее существующая транзакция...
  db.transaction(() => {
    for (const book of batch) {
      // ... обработка ...
      
      // Теперь enumCache.authorId() и другие — это 100% Map.get(), 0 SQL
      const authorIds = book.authors.map(a => this.enumCache.authorId(a));
      const genreIds = book.genres.map(g => this.enumCache.genreId(g));
      // ...
    }
  })();
}
```

---

#### Шаг 1.3: Удаление дублирования кода

После внедрения `bulkInsert()`, методы `authorId()`, `genreId()` и т.д. всё ещё нужны для **fallback** (если вдруг значение не найдено в кэше — маловероятно, но возможно при гонках).

**Оптимизировать существующие методы:**

```typescript
authorId(name: string): number {
  const id = this.authors.get(name);
  if (id != null) return id;
  
  // Fallback: должно срабатывать крайне редко
  console.warn(`EnumCache miss for author "${name}" — fallback to SQL`);
  this.stmts.insertAuthor.run(name);
  const result = (this.stmts.getAuthor.get(name) as { id: number });
  this.authors.set(name, result.id);
  return result.id;
}
```

---

### Ожидаемый эффект

| Метрика | До | После |
|---------|-----|-------|
| SQL на 1 новый author | 2 (INSERT + SELECT) | 0 (всё в bulk) |
| SQL на batch 5000 книг (150K авторов) | ~300K | ~12 (6 INSERT + 6 SELECT) |
| Время на enum-операции | 10-15% импорта | <1% импорта |
| **Общее ускорение** | | **1.3-1.5x** |

---

## Изменение 2: Дополнительные PRAGMA

### Проблема

**Уже реализовано** (строка ~1043):

```typescript
db.pragma('synchronous = OFF');         // ✓
db.pragma('foreign_keys = OFF');        // ✓
db.pragma('cache_size = -200000');      // ✓ 200MB
```

**Не хватает:**

```typescript
db.pragma('mmap_size = 1073741824');    // ❌ 1GB
db.pragma('wal_autocheckpoint = 0');    // ❌ отложить
db.pragma('locking_mode = EXCLUSIVE');  // ❌ нет оверхеда
```

---

### Решение

**Файл:** `src/services/importService.ts`

**Найти место после строки 1044** (где устанавливаются PRAGMA)

**Добавить:**

```typescript
// ─── Оптимизация SQLite для массового импорта ──────────────────────────────
db.pragma('journal_mode = WAL');
db.pragma('synchronous = OFF');              // Риск: потеря ~1сек при крэше
db.pragma('foreign_keys = OFF');             // Отключено на время импорта
db.pragma('cache_size = -200000');           // 200 MB
db.pragma('temp_store = MEMORY');
db.pragma('mmap_size = 1073741824');         // НОВОЕ: 1GB, прямой доступ к файлам
db.pragma('wal_autocheckpoint = 0');         // НОВОЕ: отложить checkpoint до конца
db.pragma('locking_mode = EXCLUSIVE');       // НОВОЕ: убрать оверхед блокировок
// ───────────────────────────────────────────────────────────────────────────
```

**Найти место после импорта (строка ~1050-1060)**

**Добавить восстановление:**

```typescript
// ─── Восстановление настроек после импорта ─────────────────────────────────
db.pragma('wal_checkpoint(TRUNCATE)');       // Принудительный checkpoint
db.pragma('synchronous = NORMAL');           // Вернуть безопасность
db.pragma('foreign_keys = ON');              // Вернуть проверки FK
db.pragma('locking_mode = NORMAL');          // Вернуть нормальный режим
db.pragma('ANALYZE');                        // Обновить статистику query planner
// ───────────────────────────────────────────────────────────────────────────
```

---

### Объяснение PRAGMA

| PRAGMA | Значение | Эффект |
|--------|----------|--------|
| **mmap_size** | 1GB | SQLite использует memory-mapped I/O, обходя page cache ОС. Для SSD это даёт 20-30% ускорение чтения/записи |
| **wal_autocheckpoint** | 0 | Откладывает автоматический checkpoint WAL. Чекпоинт будет только один — в конце импорта. Экономит сотни мелких записей |
| **locking_mode** | EXCLUSIVE | БД эксклюзивно заблокирована на время импорта. Нет оверхеда на проверку блокировок |

---

### Ожидаемый эффект

| Метрика | До | После |
|---------|-----|-------|
| Время на SQL-операции | 100% | ~70-80% |
| Количество checkpoint'ов | Сотни | 1 (в конце) |
| Overhead на блокировки | ~5% | 0% |
| **Общее ускорение** | | **1.3-1.5x** |

---

## План работ по шагам

### День 1: EnumCache batch

| Время | Задача |
|-------|--------|
| 09:00-10:00 | Добавить методы `collectUnique()` и `bulkInsert()` в `EnumCache` |
| 10:00-11:00 | Интегрировать вызов в `_processBatch()` |
| 11:00-12:00 | Тестирование на малой выборке (1000 книг) |
| 13:00-14:00 | Замер производительности, отладка |
| 14:00-15:00 | Финальная полировка, логирование |

**Критерии приёмки:**
- ✅ Нет SQL-запросов внутри цикла обработки книг
- ✅ Логирование показывает время на enum-операции <1% от общего
- ✅ Все тесты проходят

---

### День 1 (вторая половина): PRAGMA

| Время | Задача |
|-------|--------|
| 15:00-15:30 | Добавить 3 новых PRAGMA в начало импорта |
| 15:30-16:00 | Добавить восстановление настроек в конце |
| 16:00-17:00 | Тестирование, замеры производительности |

**Критерии приёмки:**
- ✅ PRAGMA установлены до начала импорта
- ✅ Настройки восстановлены после импорта
- ✅ `wal_checkpoint(TRUNCATE)` выполнен успешно
- ✅ Замеры показывают ускорение 1.3-1.5x

---

## Тестирование

### Сценарий 1: Малая выборка

```bash
# Импортировать 1000 книг
node scripts/test-import.js --limit 1000

# Ожидаемое время: 5-10 секунд (было 15-20)
```

### Сценарий 2: Полный импорт INPX

```bash
# Импортировать полную библиотеку
node scripts/import.js --source inpx --library programming

# Ожидаемое время: 2-3 минуты на 100K книг (было 5-7)
```

### Сценарий 3: Проверка целостности

```bash
# Проверить БД после импорта
sqlite3 data/library.db "PRAGMA integrity_check"

# Проверить COUNT книг
sqlite3 data/library.db "SELECT COUNT(*) FROM books WHERE deleted_at IS NULL"
```

---

## Метрики успеха

| Метрика | Целевое значение |
|---------|------------------|
| Общее время импорта 100K книг | <3 минут (было 5-7) |
| SQL-запросов на 1 книгу | <5 (было ~10) |
| Время на enum-операции | <1% от общего |
| Количество checkpoint'ов WAL | 1 (было сотни) |

---

## Риски и откат

### Риски

| Риск | Вероятность | Митигация |
|------|-------------|-----------|
| Потеря данных при крэше | Низкая | WAL сохраняет данные, checkpoint только в конце |
| EnumCache miss (гонка) | Крайне низкая | Fallback на SQL с warning в логе |
| Переполнение памяти | Низкая | Sets для unique значений ~1-5MB на batch |

### Откат

Если что-то пошло не так:

```bash
# 1. Откатить изменения кода
git checkout HEAD -- src/services/importService.ts

# 2. Проверить целостность БД
sqlite3 data/library.db "PRAGMA integrity_check"

# 3. Принудительный checkpoint
sqlite3 data/library.db "PRAGMA wal_checkpoint(TRUNCATE)"
```

---

## Чек-лист внедрения

- [ ] **EnumCache batch**
  - [ ] Добавить `collectUnique()` метод
  - [ ] Добавить `bulkInsert()` метод
  - [ ] Интегрировать в `_processBatch()`
  - [ ] Тесты на 1000 книг
  - [ ] Замер производительности

- [ ] **PRAGMA оптимизации**
  - [ ] Добавить 3 PRAGMA в начало
  - [ ] Добавить восстановление в конце
  - [ ] Тесты на целостность БД
  - [ ] Замер производительности

- [ ] **Финальная проверка**
  - [ ] Полный тест импорта (100K книг)
  - [ ] Проверка `PRAGMA integrity_check`
  - [ ] Сравнение метрик до/после
  - [ ] Документирование результатов

---

## Приложения

### A. Benchmark скрипт

```bash
#!/bin/bash
# scripts/benchmark-import.sh

echo "Starting import benchmark..."
START=$(date +%s.%N)

node scripts/import.js --source inpx --library programming --limit 10000

END=$(date +%s.%N)
DURATION=$(echo "$END - $START" | bc)

echo "Import completed in ${DURATION}s"
echo "Books per second: $(echo "10000 / $DURATION" | bc)"
```

### B. SQL для проверки

```sql
-- Проверка количества уникальных авторов
SELECT COUNT(*) FROM enum_authors;

-- Проверка количества книг
SELECT COUNT(*) FROM books WHERE deleted_at IS NULL;

-- Проверка junction таблиц
SELECT 
  (SELECT COUNT(*) FROM book_authors) as author_links,
  (SELECT COUNT(*) FROM book_genres) as genre_links,
  (SELECT COUNT(*) FROM book_tags) as tag_links;

-- Проверка WAL
PRAGMA wal_checkpoint;
```

---

*Документ создан: 24 марта 2026 г.*  
*Версия: 1.0*
