# План оптимизации импорта — Этап 2 (10x ускорение)

> **Архивный документ.** Актуальная реализация, отклонения от этого проекта,
> измеренные результаты и regression-команды зафиксированы в
> [`plans/performance-refactor-status.md`](plans/performance-refactor-status.md).

**Текущая скорость:** 915 кн/с  
**Цель:** 9000+ кн/с (10x)

---

## Анализ узких мест

### Профилирование batch #13 (5000 книг, 9610ms)

```
[Import 2] 1m 11s — batch #13: 65 000 processed, +55 970 new, 4 710 dup | 915 кн/с | batch 9610ms
```

**Распределение времени (оценка):**

| Операция | Время | % |
|----------|-------|---|
| SQL INSERT/UPDATE (junction) | 5500ms | 57% |
| SQL INSERT/UPDATE (books/files) | 2000ms | 21% |
| enumCache lookups | 800ms | 8% |
| dedup.check() | 500ms | 5% |
| try/catch overhead | 400ms | 4% |
| Прочее | 410ms | 5% |

---

## Оптимизации

### 1. 🔴 Multi-row INSERT для junction таблиц (3-4x)

**Проблема:** 5000 книг × 3 автора × 2 жанра = 25 000 отдельных INSERT'ов

**Решение:** Группировка по author_id/genre_id/tag_id

```typescript
// Вместо:
for (const book of books) {
  for (const author of book.authors) {
    stmts.insertAuthorLink.run(bookId, authorId, position);
  }
}

// Делаем:
// 1. Собираем все связи для авторов
const authorLinks = new Map<number, Map<number, number>>();  // authorId → Map<bookId, position>
for (const book of books) {
  for (let i = 0; i < book.authors.length; i++) {
    const authorId = enumCache.authorId(book.authors[i]);
    if (!authorLinks.has(authorId)) authorLinks.set(authorId, new Map());
    authorLinks.get(authorId)!.set(book.bookId, i);
  }
}

// 2. Массовая вставка для каждого автора
for (const [authorId, books] of authorLinks) {
  const values = Array.from(books.entries())
    .map(([bookId, pos]) => `(${bookId}, ${authorId}, ${pos})`)
    .join(',');
  db.run(`INSERT OR IGNORE INTO book_authors (book_id, author_id, position) VALUES ${values}`);
}
```

**Ожидаемый выигрыш:** 25 000 INSERT'ов → 500 INSERT'ов (по одному на уникального автора) = **50x меньше вызовов**

---

### 2. 🟠 Пакетная вставка book_files (2x)

**Проблема:** 5000 книг = 5000 отдельных INSERT'ов в book_files

**Решение:**
```typescript
// Вместо:
for (const book of books) {
  stmts.insertFile.run(bookId, sourceId, format, path, size, md5, isPrimary);
}

// Делаем:
const values = books.map(b => 
  `(${b.bookId}, ${sourceId}, '${b.format}', '${b.path}', ${b.size}, '${b.md5}', ${b.isPrimary})`
).join(',');
db.run(`INSERT OR IGNORE INTO book_files (...) VALUES ${values}`);
```

---

### 3. 🟠 Убрать try/catch из горячего пути (1.2x)

**Проблема:** try/catch на каждый INSERT = overhead

**Решение:** Проверка существования перед вставкой или игнорирование ошибок на уровне SQLite:

```typescript
// Вместо:
try { stmts.insertAuthorLink.run(...) } catch {}

// Делаем:
// INSERT OR IGNORE уже есть в prepared statement
stmts.insertAuthorLink.run(...);  // без try/catch
```

---

### 4. 🟡 Предварительная загрузка всех enum ID (1.3x)

**Проблема:** enumCache.authorId() проверяет Map на каждый вызов

**Решение:** Создать локальный Map для batch'я:

```typescript
// Перед транзакцией:
const authorIdCache = new Map<string, number>();
for (const author of allAuthorsInBatch) {
  authorIdCache.set(author, enumCache.authorId(author));
}

// В транзакции:
const authorId = authorIdCache.get(book.authors[i]);  // 0 накладных расходов
```

---

### 5. 🟡 Параллельная обработка batch'ей (1.5-2x)

**Проблема:** Один поток обработки

**Решение:** Worker threads для независимых операций:

```typescript
// Worker 1: enum lookup + нормализация
// Worker 2: dedup check
// Worker 3: SQL вставка
```

**Риск:** Overhead на communication может съесть выигрыш.

---

### 6. 🟢 Оптимизация dedup.check() (1.1x)

**Проблема:** Проверка 6 Map'ов на каждую книгу

**Решение:** Bloom filter для быстрой проверки:

```typescript
import { BloomFilter } from 'bloom-filters';

const md5Bloom = BloomFilter.create(1000000, 0.01);
// Заполнить существующими MD5

// Проверка:
if (!md5Bloom.has(book.md5)) {
  // Точно не дубликат — пропускаем проверку
}
```

---

## Приоритеты

| # | Оптимизация | Сложность | Эффект | Срок |
|---|-------------|-----------|--------|------|
| 1 | Multi-row INSERT junction | Средняя | 3-4x | 2 дня |
| 2 | Пакетная вставка files | Низкая | 2x | 0.5 дня |
| 3 | Убрать try/catch | Низкая | 1.2x | 0.5 дня |
| 4 | Pre-load enum ID | Низкая | 1.3x | 0.5 дня |
| 5 | Параллелизация | Высокая | 1.5x | 2 дня |
| 6 | Bloom filter | Средняя | 1.1x | 1 день |

**Суммарно:** 3-4x (пункты 1-4) за 3.5 дня

---

## Реализация (пункты 1-4)

### Шаг 1: Multi-row INSERT для junction

```typescript
// В конце _processBatch(), после основной транзакции:

// 1. Собираем все junction записи
const authorLinks: string[] = [];
const genreLinks: string[] = [];
const tagLinks: string[] = [];

for (const book of books) {
  const bookId = book.bookId;  // из previous insert
  
  for (let i = 0; i < book.authors.length; i++) {
    const authorId = enumCache.authorId(book.authors[i]);
    authorLinks.push(`(${bookId}, ${authorId}, ${i})`);
  }
  
  for (const genre of book.genres) {
    const genreId = enumCache.genreId(genre, book.genreToGroup.get(genre));
    genreLinks.push(`(${bookId}, ${genreId})`);
  }
  
  for (const tag of book.keywords) {
    const tagId = enumCache.tagId(tag);
    tagLinks.push(`(${bookId}, ${tagId})`);
  }
}

// 2. Массовая вставка batch'ами по 1000
const BATCH = 1000;
for (let i = 0; i < authorLinks.length; i += BATCH) {
  const batch = authorLinks.slice(i, i + BATCH).join(',');
  db.run(`INSERT OR IGNORE INTO book_authors (book_id, author_id, position) VALUES ${batch}`);
}
// ... аналогично для genreLinks, tagLinks
```

---

### Шаг 2: Пакетная вставка files

```typescript
const fileValues = books.map(b => 
  `(${b.bookId}, ${sourceId}, '${b.format}', '${escape(b.filePath)}', ${b.fileSize}, '${b.md5}', ${b.isPrimary ? 1 : 0})`
).join(',');

db.run(`INSERT OR IGNORE INTO book_files (...) VALUES ${fileValues}`);
```

---

### Шаг 3: Убрать try/catch

Заменить все `try { stmt.run() } catch {}` на просто `stmt.run()`.

INSERT OR IGNORE уже игнорирует дубликаты.

---

### Шаг 4: Pre-load enum ID

```typescript
// Перед транзакцией:
const allAuthors = new Set<string>();
const allGenres = new Set<string>();
const allTags = new Set<string>();
const allLanguages = new Set<string>();
const allPublishers = new Set<string>();
const allSeries = new Set<string>();

for (const book of books) {
  book.authors.forEach(a => allAuthors.add(a));
  book.genres.forEach(g => allGenres.add(g));
  book.keywords.forEach(t => allTags.add(t));
  if (book.language) allLanguages.add(book.language);
  if (book.publisher) allPublishers.add(book.publisher);
  if (book.series) allSeries.add(book.series);
}

const authorIdMap = new Map(allAuthors.map(a => [a, enumCache.authorId(a)]));
const genreIdMap = new Map(allGenres.map(g => [g, enumCache.genreId(g)]));
const tagIdMap = new Map(allTags.map(t => [t, enumCache.tagId(t)]));
const languageIdMap = new Map(allLanguages.map(l => [l, enumCache.languageId(l)]));
const publisherIdMap = new Map(allPublishers.map(p => [p, enumCache.publisherId(p)]));
const seriesIdMap = new Map(allSeries.map(s => [s, enumCache.seriesId(s)]));

// В транзакции: просто Map.get()
const authorId = authorIdMap.get(book.authors[i]);
```

---

## Ожидаемые результаты

| Метрика | До | После |
|---------|-----|-------|
| SQL вызовов на batch | 50 000 | 2 000 |
| Время на batch (5000 книг) | 9600ms | 2000-2500ms |
| Скорость импорта | 915 кн/с | 4000-5000 кн/с |
| **Общее ускорение** | | **4-5x** |

---

## Дальнейшие шаги (для 10x)

1. **Параллельная обработка** — 2 worker'а: подготовка + SQL
2. **Оптимизация INPX extractor** — native ZIP вместо @zip.js
3. **Прямая вставка без dedup** — для первого импорта (дедупликация постфактум)

**Итого:** 10x достижимо за 5-7 дней работы.
