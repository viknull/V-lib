# План внедрения автономного режима (PWA + offline reading)

## Цель

Добавить в `book-lib` автономный режим, при котором:

1. Приложение устанавливается как PWA.
2. UI открывается без сети.
3. Пользователь может заранее сохранить книгу на устройство.
4. Сохранённые книги читаются без доступа к сайту.
5. Прогресс чтения и часть пользовательского состояния сохраняются локально и синхронизируются после восстановления сети.

Первый целевой сценарий:

- пользователь онлайн открывает библиотеку;
- добавляет книгу в закладки / список чтения;
- файл книги, метаданные, секции и обложка сохраняются локально;
- позже пользователь открывает PWA без сети;
- видит список офлайн-книг;
- открывает сохранённую книгу и читает её без запросов к серверу;
- прогресс сохраняется локально и синхронизируется при следующем онлайне.

Не включать в первую фазу:

- полный офлайн-каталог всей библиотеки;
- офлайн-поиск по всей серверной базе;
- офлайн-админку;
- офлайн-импорт/экспорт;
- офлайн-материалы книги, если они не входят в минимальный пользовательский сценарий.

---

## Текущее состояние проекта

### Что уже есть

- Next.js App Router приложение.
- Серверный API для книг, файла книги, секций, прогресса.
- Три режима чтения:
  - EPUB/FB2/TXT/MD через `FoliateViewer`
  - PDF через `PdfViewer`
  - DJVU через `DjvuViewer`
- Все ридеры уже умеют читать из `Blob` / `File` / `ArrayBuffer` после загрузки.
- Настройки ридера уже живут в `localStorage`.

### Что мешает офлайн-режиму сейчас

- Нет `manifest.webmanifest`.
- Нет service worker.
- Нет IndexedDB/OPFS слоя.
- Страница чтения получает данные книги только через серверный API.
- Все ридеры загружают файл только через `/api/books/:id/file`.
- Прогресс чтения читается и пишется только в серверный API.
- Auth завязан на серверный cookie, офлайн он не работает.

### Ключевой архитектурный вывод

Офлайн-режим нельзя реализовать только HTTP-кэшем и service worker.

Нужен явный локальный слой данных:

- локальное хранилище метаданных книги;
- локальное хранилище файла книги;
- локальное хранилище прогресса;
- очередь отложенной синхронизации.

---

## Принципы реализации

1. **Local-first для сохранённых книг**
   Если книга сохранена локально, ридер должен открывать локальную копию даже при наличии сети.

2. **Offline по действию "добавить в закладки"**
   Не добавлять отдельную кнопку `Сохранить офлайн`. Книга сохраняется локально автоматически, когда пользователь добавляет её в список чтения со статусом `reading`, `want_to_read` или `read`.

3. **Разделение app shell и content cache**
   UI и runtime кэшируются service worker.
   Книги и их метаданные хранятся в IndexedDB/OPFS.

4. **Не ломать текущий онлайн-путь**
   Онлайн-режим должен продолжать работать по текущим API, пока офлайн-слой постепенно внедряется.

5. **Graceful degradation**
   Если офлайн-хранилище недоступно или заполнено, приложение должно продолжить онлайн-работу и показать понятную ошибку.

---

## Целевая архитектура

### 1. PWA shell

Добавить:

- `public/manifest.webmanifest`
- service worker
- регистрацию service worker на клиенте
- offline fallback page

Назначение:

- установка приложения;
- запуск в standalone;
- кэширование базового shell;
- кэширование viewer assets;
- поддержка offline navigation для уже открываемых страниц.

### 2. Offline content layer

Добавить клиентский модуль, например:

- `src/offline/offlineBookStore.ts`
- `src/offline/offlineSyncQueue.ts`
- `src/offline/db.ts`
- `src/offline/types.ts`

Хранилище должно содержать:

- запись книги;
- бинарный файл книги;
- секции книги;
- обложку;
- локальный прогресс;
- очередь sync-операций.

### 3. Reader asset resolver

Вместо прямого `fetch('/api/books/:id/file')` ридеры должны использовать абстракцию:

- `getBookMeta(bookId)`
- `getBookSections(bookId)`
- `getBookBinary(bookId, format?)`

Эта абстракция сначала смотрит в локальное хранилище, затем в сеть.

### 4. Sync layer

Когда сеть есть:

- локальные progress updates отправляются на сервер;
- локальная мета может освежаться;
- конфликт разрешается по `updatedAt`/`lastReadAt` стратегии.

---

## Объём первой фазы

### Обязательно

- PWA installability
- offline app shell
- автоматическое сохранение книги офлайн при добавлении в закладки / список чтения
- открытие офлайн-книги
- локальный прогресс
- sync прогресса после reconnect
- отдельный список офлайн-книг

### Можно отложить

- офлайн bookmarks/annotations
- офлайн reading-list
- офлайн materials
- background sync
- OPFS migration

---

## Выбор технологий

## Локальное хранилище

### Вариант для первой версии: IndexedDB

Причины:

- достаточно для MVP;
- хорошо работает в браузерах;
- не требует усложнения на старте;
- удобно хранить и JSON, и Blob.

Хранить:

- метаданные как JSON;
- файл книги как `Blob`;
- cover как `Blob`;
- sections как JSON.

### Когда нужен OPFS

Если офлайн-пользователи будут хранить:

- очень большие PDF/DJVU;
- десятки или сотни книг;
- много тяжёлых бинарников.

На первом этапе OPFS не обязателен. Архитектуру надо заложить так, чтобы потом можно было заменить backend хранения бинарников.

## Service worker

Минимальный путь:

- собственный `sw.js` без тяжёлого фреймворка.

Почему:

- потребности проекта пока понятные;
- кэширование несложное;
- меньше магии и проще контроль.

Если позже появятся сложные стратегии и версии кэшей, можно перейти на Workbox.

---

## Дизайн данных в IndexedDB

Предлагаемая схема:

### Database name

- `book-lib-offline`

### Version

- `1`

### Object stores

#### `offline_books`

Ключ: `bookId`

Поля:

- `bookId: number`
- `title: string`
- `author?: string`
- `authors?: string[]`
- `description?: string`
- `language?: string`
- `coverObjectUrlCacheKey?: string | null`
- `coverBlob?: Blob | null`
- `primaryFormat?: string`
- `formats?: string[]`
- `year?: number`
- `series?: string`
- `seriesIndex?: number`
- `libraryId?: number`
- `savedAt: number`
- `updatedAt: number`
- `sizeBytes?: number`
- `source: 'server'`
- `isComplete: boolean`

Индексы:

- `savedAt`
- `updatedAt`
- `title`

#### `offline_book_files`

Ключ: составной или `bookId::format`

Поля:

- `key: string`
- `bookId: number`
- `format: string`
- `blob: Blob`
- `sizeBytes: number`
- `mimeType: string`
- `savedAt: number`

Индексы:

- `bookId`

#### `offline_book_sections`

Ключ: `bookId`

Поля:

- `bookId: number`
- `sections: BookSection[]`
- `savedAt: number`

#### `offline_progress`

Ключ: `bookId`

Поля:

- `bookId: number`
- `locationCfi?: string`
- `sectionId?: number`
- `sectionIndex?: number`
- `sectionHref?: string`
- `fraction?: number`
- `scrollPosition?: number`
- `isCompleted?: boolean`
- `updatedAt: number`
- `dirty: boolean`

#### `sync_queue`

Ключ: auto-increment

Поля:

- `id`
- `type: 'progress' | 'bookmark' | 'annotation' | 'reading-list'`
- `bookId: number`
- `payload: unknown`
- `createdAt: number`
- `updatedAt: number`
- `attemptCount: number`
- `lastError?: string`

Индексы:

- `type`
- `bookId`
- `createdAt`

#### `offline_meta`

Ключ: string

Для:

- schema flags
- app-level timestamps
- last sync markers

---

## Новые модули

### `src/offline/types.ts`

Содержит:

- типы записей IndexedDB;
- типы sync queue;
- типы состояния offline download.

### `src/offline/db.ts`

Отвечает за:

- открытие IndexedDB;
- миграции версий БД;
- low-level CRUD helpers.

### `src/offline/offlineBookStore.ts`

Главный API для работы с офлайн-книгами.

Методы:

- `saveBookOffline(bookId: number): Promise<void>`
- `removeOfflineBook(bookId: number): Promise<void>`
- `isBookSavedOffline(bookId: number): Promise<boolean>`
- `getOfflineBook(bookId: number): Promise<OfflineBookRecord | null>`
- `getOfflineBookFile(bookId: number, format?: string): Promise<Blob | null>`
- `getOfflineSections(bookId: number): Promise<BookSection[] | null>`
- `listOfflineBooks(): Promise<OfflineBookRecord[]>`
- `saveOfflineProgress(bookId: number, progress: ...)`
- `getOfflineProgress(bookId: number)`

### `src/offline/network.ts`

Помощники:

- `isOnline()`
- подписка на `online/offline`
- обёртки retry/backoff

### `src/offline/offlineSyncQueue.ts`

Методы:

- `enqueueProgressUpdate(...)`
- `flushQueue()`
- `flushProgressQueue()`
- `startAutoSync()`

### `src/offline/bookAssetResolver.ts`

Единая точка для ридеров и reader page:

- `resolveBookMeta(bookId)`
- `resolveBookSections(bookId)`
- `resolveBookFile(bookId, format?)`

Стратегия:

1. если офлайн-книга есть, вернуть локальные данные;
2. иначе пойти в сеть;
3. при успехе можно частично прогреть локальный cache по желанию.

---

## Изменения в UI и страницах

### 1. PWA bootstrap

Добавить:

- клиентский компонент регистрации service worker;
- метаданные manifest в layout;
- иконки приложения.

Изменяемые файлы:

- `src/app/layout.tsx`
- `public/manifest.webmanifest`
- `public/icons/*`
- `public/sw.js`
- возможно `src/components/PwaBootstrap.tsx`

### 2. Страница книги / карточки книги

Добавить:

- состояние загрузки;
- индикатор `Сохранено офлайн`;
- кнопку `Удалить офлайн`.

Отдельную кнопку `Сохранить офлайн` не добавлять. Триггер сохранения находится в текущем сценарии закладок: `BookmarkButton` -> `readingListStore.setStatus()`.

Точки интеграции:

- `BookCard.tsx`
- `BookCardCompact.tsx`
- `BookCardExtended.tsx`
- страницы деталей книги, если нужно.

### 3. Страница списка офлайн-книг

Новая страница:

- `/offline`

Показывает:

- сохранённые книги;
- размер;
- дату сохранения;
- прогресс;
- действия `Открыть`, `Удалить`.

Новые файлы:

- `src/app/offline/page.tsx`
- вспомогательные компоненты по необходимости.

### 4. Reader page

Изменить [reader page](`src/app/reader/[id]/page.tsx`) так, чтобы:

- `loadBook()` сначала проверял local store;
- `loadMaterials()` в первой фазе мог просто пропускаться в offline;
- чтение продолжало работать без сети;
- прогресс писал локально и в очередь sync.

### 5. Ридеры

Изменить:

- `src/components/FoliateViewer.tsx`
- `src/components/reader/PdfViewer.tsx`
- `src/components/reader/DjvuViewer.tsx`

Задача:

- убрать прямой `fetch('/api/books/:id/file')` из компонентов;
- заменить на вызов `bookAssetResolver`;
- для EPUB/FB2/TXT/MD отдавать `File`;
- для PDF/DJVU отдавать `ArrayBuffer`.

---

## Изменения в сохранении прогресса

### Текущий недостаток

Сейчас прогресс зависит от сервера и теряется как онлайн-only поведение.

### Новый поток

При каждом обновлении прогресса:

1. сохранить в локальный store;
2. если сеть есть:
   - попытаться отправить на сервер;
   - при ошибке положить в queue;
3. если сети нет:
   - сразу положить в queue.

### Стратегия синхронизации

Для `progress` достаточно last-write-wins:

- локальная запись содержит `updatedAt`;
- при flush отправляется последняя версия на книгу;
- в очереди старые progress-события можно схлопывать.

### Что менять

- `src/components/ProgressTracker.tsx`
- `src/app/reader/[id]/page.tsx`

Рекомендуемое решение:

- вынести `useOfflineProgressTracker(bookId)` или `saveReadingProgress(bookId, progress)`.

---

## Service worker: функциональные требования

### Должен кэшировать

- HTML shell / offline fallback
- `_next/static/*`
- CSS
- JS chunks
- viewer assets:
  - `/api/pdfjs/*`
  - `/api/djvujs`
- manifest
- иконки

### Может кэшировать opportunistically

- cover images
- некоторые GET API для book meta, если это помогает UX

### Не должен быть единственным местом хранения книг

Книги хранить только в IndexedDB/OPFS, а не надеяться на `Cache Storage` для больших бинарников.

### Стратегии

- `Cache First` для статических ассетов
- `Network First with fallback` для HTML navigation
- `Stale While Revalidate` для мелких read-only ресурсов по необходимости

---

## Последовательность внедрения

## Этап 1. Подготовка инфраструктуры

### Задачи

- Добавить manifest.
- Добавить service worker.
- Добавить регистрацию SW.
- Добавить offline fallback страницу.

### Результат

- приложение можно установить;
- shell открывается без сети;
- навигация не падает полностью.

### Критерий готовности

- Chrome предлагает `Install app`;
- после загрузки приложения и отключения сети открывается хотя бы базовый UI.

---

## Этап 2. Локальная БД и offline store

### Задачи

- Реализовать IndexedDB слой.
- Создать `offlineBookStore`.
- Описать схему stores и миграции.

### Результат

- можно положить книгу, файл, секции и прогресс в локальное хранилище;
- можно получить список сохранённых книг.

### Критерий готовности

- dev-инструментом видно записи в IndexedDB;
- API store покрывает операции save/load/delete/list.

---

## Этап 3. Скачивание книги офлайн

### Задачи

- Реализовать use case `saveBookOffline(bookId)`.
- Скачивать:
  - `/api/books/:id`
  - `/api/books/:id/file`
  - `/api/books/:id/sections`
  - cover при наличии
- Сохранять их локально атомарно.

### Технические детали

Нужен transaction-like подход:

1. скачать все данные;
2. если всё успешно, записать `isComplete = true`;
3. если ошибка на середине, не оставлять битую запись.

### Результат

- у книги появляется флаг `saved offline`;
- локальный файл доступен ридеру.

---

## Этап 4. Reader local-first

### Задачи

- Вынести загрузку файла из viewer-компонентов в общий resolver.
- Reader page сначала получает метаданные из local store.
- Sections читаются локально.
- Ридеры работают без сети.

### Важное решение

Не подменять всё service worker-ом изнутри.
Сделать явный local-first код в приложении.

### Результат

- сохранённая книга открывается без сети;
- все 3 типа ридеров работают от локального бинарника.

---

## Этап 5. Локальный прогресс и sync queue

### Задачи

- Прогресс сохраняется локально сразу.
- Серверный POST становится best-effort.
- При reconnect queue flush-ится.

### Результат

- пользователь читает офлайн без потери позиции;
- после онлайна сервер догоняет локальное состояние.

---

## Этап 6. Offline library UI

### Задачи

- Страница офлайн-книг.
- Фильтр/бейдж `сохранено офлайн`.
- Управление удалением локальных копий.
- Показ размера хранилища.

### Результат

- пользователь понимает, что именно сохранено локально;
- может управлять storage.

---

## Этап 7. Hardening

### Задачи

- обработка quota exceeded;
- обработка частично скачанных книг;
- обновление локальной схемы;
- очистка старых кэшей SW;
- telemetry/logging ошибок offline flow.

---

## Подробный список изменений по файлам

## Новые файлы

- `offline_plan.md`
- `public/manifest.webmanifest`
- `public/sw.js`
- `public/icons/*`
- `src/offline/types.ts`
- `src/offline/db.ts`
- `src/offline/offlineBookStore.ts`
- `src/offline/offlineSyncQueue.ts`
- `src/offline/bookAssetResolver.ts`
- `src/offline/network.ts`
- `src/components/PwaBootstrap.tsx`
- `src/components/OfflineDownloadButton.tsx`
- `src/app/offline/page.tsx`

## Изменяемые файлы

- `src/app/layout.tsx`
- `src/app/reader/[id]/page.tsx`
- `src/components/FoliateViewer.tsx`
- `src/components/reader/PdfViewer.tsx`
- `src/components/reader/DjvuViewer.tsx`
- `src/components/ProgressTracker.tsx`
- `src/components/BookCard.tsx`
- `src/components/BookCardCompact.tsx`
- `src/components/BookCardExtended.tsx`
- возможно `src/app/lib/[librarySlug]/page.tsx`
- возможно `src/app/library/book/[id]/page.tsx`

---

## API-контракты и использование

Серверный API на первом этапе можно не менять радикально.

Будут использоваться существующие endpoints:

- `GET /api/books/:id`
- `GET /api/books/:id/file`
- `GET /api/books/:id/sections`
- `GET /api/books/:id/progress`
- `POST /api/books/:id/progress`

Но клиент перестанет напрямую завязываться на них во всех местах.

Нужно ввести клиентскую абстракцию:

- `bookRepository.getBook(bookId)`
- `bookRepository.getSections(bookId)`
- `bookRepository.getBinary(bookId, format?)`
- `bookRepository.getProgress(bookId)`
- `bookRepository.saveProgress(bookId, progress)`

Реализация:

- online path через существующий API;
- offline/local-first path через IndexedDB.

---

## Синхронизация и конфликтная модель

## Для прогресса

Простая стратегия:

- локально хранить `updatedAt`;
- серверная запись перезаписывается последним локальным состоянием.

Это приемлемо, потому что:

- чтение книги обычно идёт с одного устройства;
- конфликт редкий;
- потеря промежуточных progress-событий не важна.

## Для bookmarks/annotations

Во второй фазе:

- хранить client-generated ids;
- sync через upsert/delete events.

На первую фазу можно не включать.

---

## UX-сценарии

### Сценарий 1. Сохранение книги

1. Пользователь онлайн выбирает статус закладки: `Читаю`, `Буду читать` или `Прочитано`.
2. После успешного сохранения статуса приложение запускает фоновое сохранение книги офлайн.
3. После завершения книга появляется на странице `/offline`.
4. Статус `Не интересно` не должен скачивать книгу офлайн.

### Сценарий 2. Открытие без сети

1. Пользователь запускает установленное приложение без сети.
2. Открывает `/offline`.
3. Видит локальные книги.
4. Открывает книгу.
5. Ридер использует локальный blob/arrayBuffer.

### Сценарий 3. Прогресс офлайн

1. Пользователь читает книгу без сети.
2. Позиция сохраняется локально.
3. При следующем онлайне sync queue отправляет последнее состояние.

### Сценарий 4. Удаление локальной книги

1. Пользователь нажимает `Удалить офлайн`.
2. Удаляются:
   - бинарник
   - sections
   - cover
   - локальный progress можно оставить или тоже удалить по политике
3. Книга исчезает из `/offline`.

Рекомендуемая политика:

- локальный progress оставить, если книга остаётся в серверной библиотеке;
- удалить только локальный бинарный payload.

---

## Политика хранения и размеры

### Нужно показывать пользователю

- размер локальной книги;
- суммарный объём офлайн-хранилища;
- предупреждение при недостатке места.

### Нужно обрабатывать

- `QuotaExceededError`
- частичную загрузку
- очистку битых записей после неудачной загрузки

### Рекомендуемая практика

В `offlineBookStore.saveBookOffline()`:

- сначала скачивать всё в память/временные переменные;
- потом писать в IndexedDB;
- только после этого помечать запись complete.

---

## Безопасность и ограничения

### Что важно понимать

Если книга сохранена офлайн, бинарник находится на устройстве пользователя.
Это уже модель “trusted local access”.

Для этой функции это нормально, но надо явно принять продуктово:

- офлайн-доступ означает локальную копию файла;
- revoke доступа в офлайне без повторного контакта с сервером невозможен.

### Следствие

Не надо строить дизайн, в котором офлайн-книга зависит от живой серверной авторизации.
Это противоречит самой задаче.

---

## Тестирование

## Unit tests

Нужно покрыть:

- IndexedDB helpers
- offlineBookStore
- sync queue merge/squash логика
- bookAssetResolver fallback logic

## Integration tests

Сценарии:

1. сохранить книгу офлайн;
2. перезагрузить страницу;
3. отключить сеть;
4. открыть офлайн-книгу;
5. изменить прогресс;
6. включить сеть;
7. убедиться, что sync queue очищена.

## Manual test matrix

- EPUB offline
- FB2 offline
- PDF offline
- DJVU offline
- save/delete offline
- app reload offline
- quota exceeded
- token expired but offline book still readable

---

## Риски внедрения

## Высокие

- хранение больших PDF/DJVU в IndexedDB может упираться в quota;
- разные браузеры по-разному ведут себя с большими Blob;
- service worker легко сделать нестабильным без аккуратного versioning.

## Средние

- дублирование логики progress между local и server;
- race conditions при одновременном online/offline переключении;
- необходимость очищать старые object URLs.

## Низкие

- manifest и installability;
- offline page;
- список офлайн-книг.

---

## Рекомендуемый порядок реализации по спринтам

## Спринт 1

- manifest
- service worker
- SW registration
- offline fallback
- IndexedDB infrastructure

## Спринт 2

- offlineBookStore
- save/remove offline book
- offline list page

## Спринт 3

- reader local-first resolver
- EPUB/PDF/DJVU offline open

## Спринт 4

- local progress
- sync queue
- reconnect sync

## Спринт 5

- quota handling
- cleanup
- telemetry
- tests

---

## Definition of Done для первой версии

Фича считается готовой, если выполняются все условия:

1. Приложение устанавливается как PWA.
2. После первичной загрузки UI открывается без сети.
3. Книга автоматически сохраняется офлайн после добавления в закладки / список чтения.
4. Сохранённая EPUB/FB2/PDF/DJVU книга открывается без сети.
5. Прогресс чтения не теряется без сети.
6. После восстановления сети прогресс синхронизируется на сервер.
7. Пользователь видит список офлайн-книг и может удалить локальную копию.
8. При нехватке места пользователь получает понятную ошибку.

---

## Практические рекомендации по реализации

1. Не начинать с полного offline library sync.
2. Сначала сделать только `saved books`.
3. Не прятать основную логику в service worker.
4. Держать service worker максимально простым.
5. Сделать единый repository/resolver для данных книги.
6. Progress sync делать через схлопываемую queue, а не через firehose событий.
7. Архитектурно готовить возможность перейти с IndexedDB на OPFS для бинарников.

---

## Итог

Для `book-lib` автономный режим реалистично внедряется в два слоя:

- `PWA shell` для офлайн-запуска приложения;
- `offline content layer` для сохранённых книг и локального прогресса.

Правильная первая версия — это не “весь сайт в офлайне”, а “установленное приложение + локально сохранённые книги читаются без сети”.

Это даст максимальную пользовательскую ценность при контролируемом объёме изменений и без разрушения текущей архитектуры.
