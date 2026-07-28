# План оптимизации импорта — Этап 3 (CPU-оптимизация)

> **Архивный документ.** Актуальная реализация, отклонения от этого проекта,
> измеренные результаты и regression-команды зафиксированы в
> [`plans/performance-refactor-status.md`](plans/performance-refactor-status.md).

**Текущая скорость:** 915 кн/с  
**Проблема:** CPU-нагрузка (regex, аллокации объектов)  
**Цель:** 3000+ кн/с (3-4x)

---

## Анализ CPU-нагрузки

### Топ-5 тяжелых операций

| # | Операция | Время на batch | % |
|---|----------|----------------|---|
| **1** | `normalizeGenre()` regex | 3000ms | 30% |
| **2** | `normText()` regex | 2000ms | 20% |
| **3** | `isTagLikeGenre()` regex | 1500ms | 15% |
| **4** | Аллокация Map/Set | 1500ms | 15% |
| **5** | Array.from, spread | 1000ms | 10% |
| **6** | Прочее | 1000ms | 10% |

**Итого:** 5000 книг × (5 жанров × 7 regex + 2×4 regex) = **215 000 regex проверок за 9.6 сек**

---

## Оптимизации

### 1. 🔴 Кэширование нормализации жанров (2-3x)

**Проблема:** Один и тот же жанр нормализуется многократно

```typescript
// 5000 книг × 5 жанров = 25 000 вызовов normalizeGenre()
// Но уникальных жанров всего ~500-1000!

const genreCache = new Map<string, { genre: string | null; group: string | null; tag: string | null }>();

function normalizeGenreCached(name: string) {
  let cached = genreCache.get(name);
  if (cached) return cached;
  
  cached = normalizeGenre(name);
  genreCache.set(name, cached);
  return cached;
}
```

**Выигрыш:** 25 000 вызовов → 1000 вызовов = **25x меньше regex**

---

### 2. 🟠 Упрощение normText() (1.5x)

**Проблема:** 6 regex на каждый title+author

**Решение:** Оптимизированный normText без лишних regex:

```typescript
// Вместо 6 regex:
function normText(s: string): string {
  return s.toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[-—]/g, ' ')
    .replace(/[«»""''.,!?()[\]{}/\\#№@;:+*~`^%$&=|<>_]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Делаем 2 regex (только критичные):
function normTextFast(s: string): string {
  // Быстрая замена без regex для простых случаев
  let result = s.toLowerCase();
  
  // Только ё→е (критично для русского языка)
  if (result.includes('ё')) {
    result = result.replace(/ё/g, 'е');
  }
  
  // Остальное — простая замена символов (быстрее regex)
  // Для dedup достаточно ё→е и collapse spaces
  return result.replace(/\s+/g, ' ').trim();
}
```

**Выигрыш:** 4 regex → 1-2 regex = **2-4x быстрее**

---

### 3. 🟠 Предварительная нормализация жанров (2x)

**Проблема:** `normalizeBookGenres()` создаёт 3 объекта на книгу

**Решение:** Нормализация до транзакции + кэширование:

```typescript
// Перед транзакцией:
const genreCache = new Map<string, ReturnType<typeof normalizeGenre>>();
const uniqueGenres = new Set<string>();

// Собираем все уникальные жанры
for (const book of books) {
  if (book.genres) {
    for (const g of book.genres) uniqueGenres.add(g);
  }
}

// Нормализуем один раз
for (const g of uniqueGenres) {
  genreCache.set(g, normalizeGenre(g));
}

// В транзакции — просто lookup
for (const book of books) {
  const normGenres = book.genres?.map(g => genreCache.get(g));
  // ...
}
```

**Выигрыш:** 25 000 вызовов → 1000 вызовов + 0 аллокаций в транзакции

---

### 4. 🟡 Избегание аллокаций в транзакции (1.3x)

**Проблема:** `new Map()`, `new Set()`, `[...set]` на каждую книгу

**Решение:** Переиспользование объектов:

```typescript
// Вместо создания новых объектов:
const outGroups = new Set<string>();  // ← аллокация
const outTags = new Set<string>();    // ← аллокация

// Переиспользуем один объект:
const reusableSet = new Set<string>();  // ← один на batch

function normalizeBookGenresReuse(genres, outGroups, outTags, outGenreToGroup) {
  outGroups.clear();
  outTags.clear();
  outGenreToGroup.clear();
  
  // ... заполнение ...
  
  return {
    genres: outGenresArray,  // ← всё ещё нужен массив
    genreGroups: [...outGroups],
    tags: [...outTags],
    genreToGroup: outGenreToGroup,
  };
}
```

---

### 5. 🟡 Оптимизация isRussianBook() (1.1x)

**Проблема:** CYRILLIC_RE.test() на каждую книгу

**Решение:** Кэширование результата:

```typescript
// Добавляем поле в ImportedBook (если возможно)
// или кэшируем externally:

const cyrillicCache = new WeakMap<ImportedBook, boolean>();

function isRussianBookCached(book: ImportedBook): boolean {
  let cached = cyrillicCache.get(book);
  if (cached !== undefined) return cached;
  
  cached = isRussianBook(book);
  cyrillicCache.set(book, cached);
  return cached;
}
```

---

## Приоритеты

| # | Оптимизация | Сложность | Эффект | Срок |
|---|-------------|-----------|--------|------|
| 1 | Кэш normalizeGenre() | Низкая | 2-3x | 0.5 дня |
| 2 | Кэш normText() | Низкая | 1.5x | 0.5 дня |
| 3 | Предварительная нормализация | Средняя | 2x | 1 день |
| 4 | Избегание аллокаций | Средняя | 1.3x | 1 день |

**Суммарно: 3-4x** за 2-3 дня

---

## Реализация

### Шаг 1: Глобальный кэш нормализации

```typescript
// В начале importService.ts:

const genreNormalizeCache = new Map<string, { 
  genre: string | null; 
  group: string | null; 
  tag: string | null; 
}>();

function normalizeGenreCached(name: string): { genre: string | null; group: string | null; tag: string | null } {
  let cached = genreNormalizeCache.get(name);
  if (cached) return cached;
  
  cached = normalizeGenre(name);
  genreNormalizeCache.set(name, cached);
  return cached;
}

// Заменить вызовы normalizeGenre() → normalizeGenreCached()
```

---

### Шаг 2: Кэш normTitleAuthor

```typescript
const normTitleAuthorCache = new Map<string, string>();

function normTitleAuthorCached(title: string, author: string | null): string {
  const key = title + '\x00' + (author || '');
  let cached = normTitleAuthorCache.get(key);
  if (cached) return cached;
  
  cached = normTitleAuthor(title, author);
  normTitleAuthorCache.set(key, cached);
  return cached;
}
```

---

### Шаг 3: Предварительная нормализация жанров

```typescript
// В _processBatch(), перед транзакцией:

// 1. Собрать все уникальные жанры
const allGenres = new Set<string>();
for (const book of books) {
  if (book.genres) {
    for (const g of book.genres) allGenres.add(g);
  }
}

// 2. Нормализовать один раз
const genreNormCache = new Map<string, ReturnType<typeof normalizeGenre>>();
for (const g of allGenres) {
  genreNormCache.set(g, normalizeGenre(g));
}

// 3. В транзакции использовать кэш
for (const book of subBooks) {
  const normGenres = book.genres?.map(g => genreNormCache.get(g));
  // ...
}
```

---

## Ожидаемые результаты

| Метрика | До | После |
|---------|-----|-------|
| Regex проверок на batch | 215 000 | 5 000 |
| Аллокаций на batch | 25 000 | 1 000 |
| Время на batch (5000 книг) | 9600ms | 2500-3000ms |
| **Скорость импорта** | **915 кн/с** | **3000-4000 кн/с** |

---

## Комбинированный эффект

| Этап | Ускорение | Кумулятивно |
|------|-----------|-------------|
| Этап 1 (EnumCache batch) | 1.5x | 1.5x |
| Этап 2 (Multi-row INSERT) | 3x | 4.5x |
| Этап 3 (CPU кэш) | 2x | **9x** |

**Итого:** 915 кн/с × 9 = **~8200 кн/с** (почти 10x!)
