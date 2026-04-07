# Project Overview & Technical Assessment

> Generated: 2026-04-06

## Краткое резюме

Это полноценная система управления электронными библиотеками на Next.js: поддержка нескольких библиотек, 5 источников импорта, встроенный читалка (EPUB, FB2, PDF, DJVU), SQLite-бэкенд. Проект демонстрирует продуманную архитектуру, но требует доработки в части тестирования, документации и доступности.

**Общая оценка: 7.3/10 — хорошая база, годная для продакшена, но нуждается в тестах и hardening.**

---

## Архитектура

### Слои

```
UI (32 компонента)
  └── State (Zustand: readerSettings, libraryFilters, libraries, readingList)
        └── API routes (54 эндпойнта в src/app/api/)
              └── Services (src/services/ — business logic)
                    └── SQLite (data/library.db) + covers (data/covers/)
```

### Оценка: 8/10

**Хорошо:**
- Чёткое разделение слоёв — сервисы, API, компоненты, стор не смешаны
- Единообразный паттерн: каждый источник импорта реализует единый интерфейс `BookImporter`
- TypeScript strict mode, типы вынесены в `src/types/`
- Zustand: маленькие, сфокусированные сторы без god-state
- Next.js App Router с правильным разделением Server/Client компонентов

**Проблемы:**
- Сервисы — экспортируемые object literal вместо классов, снижает тестируемость
- Риски циклических зависимостей: `importService` → `bookService`
- Нет формального middleware-слоя (только редирект на `/login`)

---

## База данных

### Оценка: 8.5/10

**Хорошо:**
- Нормализованная схема: junction-таблицы для авторов, жанров, серий, тегов
  - `book_authors(book_id, author_id, position)` — порядок авторов сохраняется
  - `book_series(book_id, series_id, series_index, position)` — поддержка нескольких серий
- Enum-таблицы: `enum_authors`, `enum_genres`, `enum_series`, `enum_tags`, `enum_languages`
- Частичные индексы (`WHERE deleted_at IS NULL`) для быстрой сортировки
- FTS5 для полнотекстового поиска
- PRAGMA-оптимизация: WAL, `cache_size=-64MB`, `mmap_size=256MB`
- Reverse-pagination: при большом OFFSET меняет направление сортировки (экономит скан)
- COUNT cache с TTL 1 мин, filter cache с TTL 5 мин
- EnumCache — предзагрузка всех enum в память перед импортом

**Проблемы:**
- Нет версионирования миграций (нет up/down, нет таблицы migration history)
- 24+ скриптов запускаются вручную, нет авто-ранера
- Нет механизма rollback
- При 1M+ книгах COUNT-запросы при сбросе кэша будут медленными
- `GROUP_CONCAT` в SQLite имеет лимит в 1000 символов — длинные списки авторов могут обрезаться

---

## Система импорта (5 источников)

### Оценка: 9/10

**Общий интерфейс** (`src/services/importers/`):
- `validate()` — проверка конфига перед импортом
- `scan()` — `AsyncGenerator<ImportedBook>` — потоковая обработка без загрузки всего в RAM
- `getFileContent()` — извлечение файла
- `getCover()` — обложка

**Источники:**

| Имporter | Особенности |
|----------|-------------|
| **FilesystemImporter** | Рекурсивный обход, 19 форматов, virtual paths `fs://sourceId/path` |
| **InpxImporter** | Российский INPX-стандарт, ZIP/7z, инкрементный импорт по content hash |
| **FlibImporter** | MySQL Flibusta, batch-загрузка, маппинг жанров |
| **LibgenImporter** | MariaDB Library Genesis, 5000 книг/батч |
| **CatalogDbImporter** | Локальный SQLite catalog.db, эвристический парсинг мета из названий |

**Хорошо:**
- AsyncGenerator: не держит все книги в RAM
- Инкрементный импорт в INPX (отслеживание hash)
- Прогресс-коллбэки для UI

**Проблемы:**
- InpxImporter читает весь ZIP в RAM через `readFileSync` → `new Blob([data])`
- Несогласованная обработка ошибок: FilesystemImporter молча пропускает, другие бросают исключения
- MySQL-пароли хранятся в конфиге (нет secrets management)
- Нет таймаутов на длительные импорты

---

## API & Безопасность

### Оценка: 7.5/10

**Хорошо:**
- JWT (jose, HS256, 7 дней) в httpOnly cookie
- bcryptjs с salt round 10
- Все чувствительные маршруты защищены `requireAuth`/`requireAdmin`
- Защита от path traversal в `fileUtils.ts` (`validateRootPath`, `sanitizeFilename`)
- Параметризованные запросы (SQL injection защищён)
- Bounds-checking параметров пагинации

**Проблемы:**
- Нет refresh token — через 7 дней пользователь выходит сам
- Нет revocation токенов (logout не инвалидирует на сервере)
- Нет CSRF-защиты
- Нет rate limiting на `/api/auth/login`
- `JWT_SECRET` не валидируется при старте — ошибка только при первом логине
- Нет schema validation (Zod/Joi) — ручной парсинг везде

---

## UI / Компоненты

### Оценка: 7.5/10 (accessibility: 4/10)

**Хорошо:**
- 32 компонента с чёткими prop-интерфейсами
- Tailwind + DaisyUI: light/dark/sepia темы
- Zustand: правильные `'use client'` директивы, immutable updates
- PDF / DJVU / EPUB / FB2 — отдельные вьюеры под каждый формат
- `filterVersion` counter для синхронизации URL-фильтров (изящное решение)

**Проблемы (критично):**
- **Нет ни одного `aria-*` атрибута** в компонентах
- Кнопки с иконками без `aria-label` (MdAddCircle, MdSort и др.)
- Поля поиска без `<label>`
- `LazyCover` без `alt`-атрибута
- Нет keyboard navigation
- Нет семантического HTML (`<div onClick>` вместо `<button>`)

---

## Производительность

### Оценка: 7/10

**Оптимизации есть:**
- Индексы на `title_sort`, `author_sort` с `WHERE deleted_at IS NULL`
- Natural sort (`NATURAL_SORT_KEY()`)
- Reverse-pagination для больших OFFSET
- Многоуровневый кэш (COUNT, filters, DjVu-страницы)

**Риски при 1M+ книг:**
- COUNT при сбросе кэша — полный скан
- ZIP в память целиком при INPX-импорте
- Нет HTTP Cache-Control заголовков (картинки, обложки)
- Нет Redis / CDN слоя
- Не протестировано реально на 1M записях

---

## Тестирование

### Оценка: 0/10

- **Тестов нет вообще** — ни unit, ни integration, ни e2e
- Нет Jest/Vitest конфига
- Нет тестовых скриптов в package.json

Это главный риск проекта: сложная логика импортеров, дедупликации и парсинга метаданных без страховки.

---

## Developer Experience

### Оценка: 7/10

**Хорошо:**
- Next.js 16, TypeScript 5.7 strict, ESLint
- 15+ npm-скриптов для миграций и утилит
- tsx для запуска скриптов без компиляции

**Проблемы:**
- Нет Prettier (форматирование непоследовательно)
- Нет pre-commit hooks (husky/lint-staged)
- Нет документации: ни API docs, ни setup guide, ни deployment guide
- Нет db:reset / db:drop скриптов
- JSDoc почти отсутствует

---

## Сводная таблица

| Аспект | Оценка | Статус |
|--------|--------|--------|
| Архитектура | 8.0 | Продуманная, чистая |
| TypeScript | 8.5 | Строгий режим, хорошие типы |
| Обработка ошибок | 7.0 | Местами молчаливые ошибки |
| База данных | 8.5 | Отличная схема и индексы |
| Система импорта | 9.0 | Лучшая часть проекта |
| UI / Компоненты | 7.5 | Хорошие, но не доступны |
| Доступность | 4.0 | Критично плохо |
| Auth / Security | 7.5 | JWT есть, CSRF/rate limit — нет |
| Производительность | 7.0 | Оптимизации есть, не проверено на масштабе |
| **Тестирование** | **0.0** | **Тестов нет совсем** |
| DX / Документация | 7.0 | Инструменты есть, доки нет |
| **Итого** | **7.3** | Хорошая база, нужны тесты и hardening |

---

## Что доработать

### Критично (высокий приоритет)

1. **Тесты** — минимум unit-тесты для импортеров, сервисов дедупликации, auth
2. **Доступность** — aria-labels, семантический HTML, keyboard navigation
3. **Rate limiting** — на `/api/auth/login` (brute force)
4. **CSRF-защита** — SameSite cookies + CSRF token для мутаций
5. **Refresh tokens** — чтобы пользователи не выходили каждые 7 дней
6. **ZIP в поток** — InpxImporter: убрать `readFileSync` + `new Blob` (риск OOM при больших архивах)

### Средний приоритет

7. **Versioned migrations** — добавить таблицу `schema_migrations` + авто-ранер
8. **Schema validation** — Zod для всех API inputs вместо ручного парсинга
9. **HTTP Cache-Control** — для обложек и статики
10. **Структурированные логи** — Pino или winston вместо `console.log`
11. **JWT_SECRET validation** — проверять при старте приложения
12. **GROUP_CONCAT limit** — явно задать `PRAGMA group_concat_max_len` или JSON-аггрегацию

### Низкий приоритет

13. Prettier + husky pre-commit
14. Документация: README, API docs, deployment guide
15. `db:reset` / `db:drop` скрипты для dev
16. Bundle analysis (`@next/bundle-analyzer`)
17. Реальный нагрузочный тест на 1M книг

---

## Что сохранить и развивать

- AsyncGenerator в импортерах — правильный паттерн, применить везде где есть итерация
- Нормализованная схема с junction-таблицами — масштабируется хорошо
- EnumCache + инкрементный импорт INPX — можно распространить на другие импортеры
- Reverse-pagination — нетривиальная оптимизация, стоит задокументировать
- Структура Zustand сторов — маленькие и сфокусированные, так и оставить
- Multi-library архитектура — хорошая основа для multi-tenant расширения

---

## Потенциал развития

| Направление | Идея |
|-------------|------|
| **Социальные функции** | Рейтинги, рецензии, списки рекомендаций |
| **Синхронизация** | OPDS-сервер для совместимости с внешними читалками (Calibre Web, KOReader) |
| **Поиск** | Семантический поиск через embeddings (векторный поиск по описаниям) |
| **Импорт** | Поддержка Calibre library (metadata.opf + books/ структура) |
| **Мобильная читалка** | PWA с offline-режимом для чтения без интернета |
| **Обложки** | AI-генерация обложек для книг без них |
| **Статистика** | Дашборд: прочитано за период, жанровая статистика, прогресс |
| **Экспорт** | Экспорт коллекции в Calibre-совместимый формат |
