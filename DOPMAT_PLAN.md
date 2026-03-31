# План: Дополнительные материалы к книге

## Концепция

Функционал позволяет прикреплять к книге дополнительные материалы (файлы, изображения, аудио, ссылки и т.д.).
Материалы общие для всех пользователей книги (`user_id` хранит автора загрузки, но не ограничивает доступ).
Материалы могут быть привязаны к конкретной секции (главе), странице или проценту прочтения.
В ридере при достижении привязанной точки показывается плашка-уведомление.

---

## 1. Модель данных

### 1.1 Таблица `book_materials`

```sql
CREATE TABLE IF NOT EXISTS book_materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id INTEGER NOT NULL,
  user_id INTEGER,                -- кто загрузил (информационное поле, не для фильтрации)

  -- Тип и содержимое
  type TEXT NOT NULL CHECK(type IN ('file', 'image', 'audio', 'video', 'link')),
  title TEXT NOT NULL,
  description TEXT,

  -- Для файлов/изображений/аудио/видео — путь на диске
  file_path TEXT,
  file_size INTEGER,
  mime_type TEXT,
  original_filename TEXT,

  -- Для ссылок
  url TEXT,

  -- Привязка к месту в книге (все необязательны, может быть без привязки)
  section_index INTEGER,       -- индекс секции (FK-like на book_sections.section_index)
  page_number INTEGER,         -- номер страницы
  progress_percent REAL,       -- прогресс 0.0-1.0
  location_cfi TEXT,           -- точная позиция EPUB CFI

  sort_order INTEGER DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX idx_book_materials_book ON book_materials(book_id);
CREATE INDEX idx_book_materials_progress ON book_materials(book_id, progress_percent);
```

> **Примечание:** Timestamps используют `CURRENT_TIMESTAMP` (строковый формат) для консистентности с остальными таблицами проекта (`book_sections`, `reading_progress` и т.д.).

### 1.2 Тип TypeScript

Файл: `src/types/index.ts`

```typescript
export type MaterialType = 'file' | 'image' | 'audio' | 'video' | 'link';

export interface BookMaterial {
  id: number;
  bookId: number;
  userId?: number | null;
  type: MaterialType;
  title: string;
  description?: string;

  // Для файлов
  filePath?: string;
  fileSize?: number;
  mimeType?: string;
  originalFilename?: string;

  // Для ссылок
  url?: string;

  // Привязка к месту
  sectionIndex?: number | null;
  pageNumber?: number | null;
  progressPercent?: number | null;  // 0.0-1.0
  locationCfi?: string | null;

  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
}
```

---

## 2. Хранение файлов

- Файлы материалов сохраняются в `data/materials/{bookId}/{timestamp}_{sanitizedFilename}`
  - `timestamp` — `Date.now()`, гарантирует уникальность без необходимости знать `materialId` до сохранения файла
  - `sanitizedFilename` — оригинальное имя файла с удалёнными спецсимволами (`<>:"/\|?*`)
- Изображения — без дополнительной обработки (в отличие от обложек)
- Ограничение размера: по умолчанию 50 МБ на файл, проверяется через заголовок `Content-Length` **до** чтения тела запроса
- **При удалении книги:** очистка директории `data/materials/{bookId}/` целиком (добавить в `bookService.delete()` или в `materialService.deleteByBookId()`)

### 2.1 Алгоритм загрузки файла

1. Проверить `Content-Length` — если превышает лимит, вернуть 413
2. INSERT запись в БД (без `file_path`)
3. Сохранить файл на диск: `data/materials/{bookId}/{Date.now()}_{sanitizedFilename}`
4. UPDATE записи с `file_path`
5. При ошибке на шаге 3-4 — откатить INSERT

---

## 3. Backend — Сервис

### 3.1 `src/services/materialService.ts`

Методы:

| Метод | Описание |
|-------|----------|
| `getByBookId(bookId)` | Все материалы книги, отсортированные по sort_order |
| `getById(id)` | Один материал по ID |
| `create(data)` | Создание записи (без файла — file_path добавляется через update) |
| `update(id, data)` | Обновление метаданных/привязки/file_path |
| `delete(id)` | Удаление записи + файла с диска |
| `deleteByBookId(bookId)` | Удаление всех материалов книги + директории (вызывается при удалении книги) |
| `reorder(bookId, ids[])` | Обновление sort_order |

> **Убран `getByProgress`** — все материалы книги загружаются на клиент при открытии ридера (обычно 0-20 штук), фильтрация по прогрессу выполняется на клиенте. Это исключает сетевые запросы при каждом скролле.

> **Убран `getBySectionIndex`** — по той же причине: клиентская фильтрация из полного списка.

---

## 4. Backend — API роуты

### 4.1 `src/app/api/books/[id]/materials/route.ts`

| Метод | Описание |
|-------|----------|
| `GET` | Список всех материалов книги (без серверной фильтрации — фильтрация на клиенте) |
| `POST` | Создание материала. `multipart/form-data` для файлов, JSON для ссылок. Проверка `Content-Length` до чтения тела |

### 4.2 `src/app/api/books/[id]/materials/[materialId]/route.ts`

| Метод | Описание |
|-------|----------|
| `GET` | Получение одного материала (метаданные) |
| `PATCH` | Обновление метаданных/привязки |
| `DELETE` | Удаление материала + файла |

### 4.3 `src/app/api/books/[id]/materials/[materialId]/file/route.ts`

| Метод | Описание |
|-------|----------|
| `GET` | Скачивание/отдача файла материала. Защита от path traversal (аналогично `/api/books/[id]/file`). RFC 5987 кодирование имени файла для не-ASCII символов |

---

## 5. Frontend — Компонент `MaterialsManager`

### 5.1 Переиспользуемый компонент

Файл: `src/components/MaterialsManager.tsx`

Единый компонент для управления материалами, используется в двух местах:
- На странице книги (таб «Материалы») — режим просмотра + управления
- В EditBookModal (таб «Материалы») — тот же компонент

Props:
```typescript
interface MaterialsManagerProps {
  bookId: number;
  sections?: BookSection[];  // для привязки к главам
  readOnly?: boolean;        // режим только просмотра (опционально)
}
```

### 5.2 Отображение списка

- Список материалов, сгруппированных по привязке:
  - **Общие** (без привязки к месту)
  - **По главам** (с section_index) — показывать название главы
  - **По прогрессу** (с progress_percent) — показывать процент
- Каждый элемент списка:
  - Иконка типа (файл/изображение/аудио/видео/ссылка)
  - Название
  - Описание (если есть, кратко)
  - Размер файла (для файлов)
  - Кнопка скачивания/открытия
- Изображения показывать с превью (миниатюра)
- Аудио — встроенный мини-плеер `<audio controls>`
- Ссылки — открываются в новой вкладке

### 5.3 Управление (если не readOnly)

**Форма добавления нового:**
- Выбор типа: файл | изображение | аудио | видео | ссылка
- Для файловых типов: `<input type="file">` с drag-and-drop зоной
- Для ссылок: текстовое поле URL
- Название (auto-fill из имени файла)
- Описание (опционально)
- Привязка к месту:
  - Без привязки
  - К главе — выпадающий список секций книги
  - К прогрессу — слайдер или числовое поле 0-100%
  - К странице — числовое поле

**Сортировка:**
- Кнопки вверх/вниз для изменения порядка

**Сохранение:**
- Материалы сохраняются сразу при добавлении (POST), не при общем Save
- Удаление тоже мгновенное (DELETE с подтверждением)
- Изменение метаданных/привязки — PATCH при потере фокуса или по кнопке

---

## 6. Frontend — Карточка книги

### 6.1 Новый таб «Материалы»

Файл: `src/app/library/book/[id]/page.tsx`

- Добавить значение `'materials'` в тип `Tab`
- Таб располагается после «Оглавление» и перед «Статистика»
- Иконка: `MdAttachFile` или `MdLibraryBooks`
- Содержимое: `<MaterialsManager bookId={bookId} sections={sections} />`
- Данные загружаются при переключении на таб (lazy load)

---

## 7. Frontend — Редактирование (EditBookModal)

### 7.1 Новый таб «Материалы»

Файл: `src/components/EditBookModal.tsx`

- Добавить таб «Материалы» после «Дополнительно»
- Содержимое: `<MaterialsManager bookId={bookId} sections={sections} />`
- Тот же компонент, что и на странице книги — единая логика

> **UX-заметка:** в отличие от остальных табов (где изменения сохраняются по кнопке Save), материалы сохраняются мгновенно. Это стоит визуально обозначить (например, отсутствием кнопки Save на этом табе или подсказкой).

---

## 8. Frontend — Ридер (плашка-уведомление)

### 8.1 Компонент `MaterialNotification`

Файл: `src/components/reader/MaterialNotification.tsx`

- Toast-подобный компонент внизу ридера (DaisyUI `toast` / кастомный)
- Анимация появления: slide-up, исчезновения: fade-out
- Содержимое плашки:
  - Иконка типа + название материала
  - Кнопка «Открыть» / «Скачать»
  - Кнопка «Закрыть» (dismiss)

### 8.2 Интеграция в ридер

Файл: `src/app/reader/[id]/page.tsx`

- При открытии ридера — загрузить все материалы книги одним запросом `GET /api/books/{id}/materials`
- Хранить в `useRef` или `useState` (не в Zustand — локальные данные ридера)
- При каждом `onProgress` — проверять совпадение с привязками на клиенте:
  - `progress_percent`: допуск ±2%
  - `section_index`: точное совпадение
  - `location_cfi`: точное совпадение (если поддерживается ридером)
- Показанные материалы запоминаются в `sessionStorage` (`dismissed_materials_{bookId}`) — переживают перезагрузку страницы, но сбрасываются при закрытии вкладки
- Каждый материал показывается максимум один раз за сессию чтения

---

## 9. Порядок реализации

### Этап 1: Фундамент (БД + типы + сервис)
1. Миграция БД — добавить таблицу `book_materials`
2. Тип `BookMaterial`, `MaterialType` в `src/types/index.ts`
3. Сервис `materialService.ts` — CRUD операции

### Этап 2: API роуты
4. `GET/POST /api/books/[id]/materials/` — список + создание
5. `GET/PATCH/DELETE /api/books/[id]/materials/[materialId]/` — одиночные операции
6. `GET /api/books/[id]/materials/[materialId]/file` — отдача файлов
7. Интеграция `deleteByBookId` в удаление книги

### Этап 3: Компонент MaterialsManager
8. Компонент `MaterialsManager` — отображение списка + загрузка + удаление + редактирование привязок

### Этап 4: Карточка книги
9. Таб «Материалы» на странице книги с `<MaterialsManager>`

### Этап 5: EditBookModal
10. Таб «Материалы» в EditBookModal с `<MaterialsManager>`

### Этап 6: Ридер
11. Компонент `MaterialNotification`
12. Интеграция уведомлений в ридер (загрузка материалов + проверка при onProgress)

---

## 10. Затрагиваемые файлы

| Файл | Изменение |
|------|-----------|
| `scripts/migrate.ts` | Новая таблица `book_materials` |
| `src/types/index.ts` | Тип `BookMaterial`, `MaterialType` |
| `src/services/materialService.ts` | **Новый** — CRUD логика + удаление файлов |
| `src/services/bookService.ts` | Вызов `materialService.deleteByBookId()` при удалении книги |
| `src/app/api/books/[id]/materials/route.ts` | **Новый** — GET, POST |
| `src/app/api/books/[id]/materials/[materialId]/route.ts` | **Новый** — GET, PATCH, DELETE |
| `src/app/api/books/[id]/materials/[materialId]/file/route.ts` | **Новый** — отдача файлов |
| `src/components/MaterialsManager.tsx` | **Новый** — переиспользуемый компонент управления материалами |
| `src/app/library/book/[id]/page.tsx` | Новый таб «Материалы» |
| `src/components/EditBookModal.tsx` | Новый таб с `<MaterialsManager>` |
| `src/components/reader/MaterialNotification.tsx` | **Новый** — плашка в ридере |
| `src/app/reader/[id]/page.tsx` | Интеграция уведомлений |
