# Plan: Electron Desktop Application

## Выбор подхода

**Nextron отклонён.** Причины:
- Единственный мейнтейнер, 117+ открытых issues
- Исторически использует `output: 'export'` (статический экспорт) — не поддерживает API routes и SSR
- Несовместим с архитектурой проекта (API routes → SQLite, серверные компоненты)

**Выбранный подход: Electron + Next.js standalone server.**

Два варианта реализации:

| | Pattern A: `next-electron-rsc` | Pattern B: localhost server |
|---|---|---|
| Суть | Перехватывает запросы через custom protocol (`app://`) | Запускает standalone сервер на свободном порту |
| API routes | Работают через protocol interceptor | Работают через `http://localhost:<port>` |
| SSR/RSC | Полная поддержка | Полная поддержка |
| Сложность | Средняя (библиотека абстрагирует) | Низкая (spawn процесса) |
| Зрелость | Относительно новая библиотека | Проверенный паттерн |
| Порт | Не нужен | Нужен свободный порт |
| Firewall | Нет popup | Может быть popup |

**Рекомендация:** начать с Pattern B (localhost) — проще отладка, проще миграция. Переход на Pattern A возможен позже.

---

## Целевой стек

- **Electron 40-41** (Chromium 144-146, Node.js 24)
- **Next.js 16** с `output: 'standalone'`
- **electron-builder 26.x** для сборки и упаковки
- **@electron/rebuild** для native модулей

---

## Структура проекта

```
book-lib/
├── electron/                    # NEW — Electron-specific code
│   ├── main.ts                  # Main process entry point
│   ├── preload.ts               # Preload script (IPC bridge)
│   ├── server.ts                # Next.js standalone server launcher
│   └── tray.ts                  # System tray icon & menu
├── resources/                   # NEW — Electron build resources
│   ├── icon.ico                 # App icon (256x256, multi-size)
│   ├── icon.png                 # App icon for Linux
│   └── installer.nsh            # NSIS installer customization (optional)
├── src/                         # Existing — без изменений в структуре
├── foliate-js/                  # Existing
├── public/                      # Existing
├── data/                        # Runtime data (moved to appData in production)
├── next.config.mjs              # Modified — add output: 'standalone'
├── electron-builder.yml         # NEW — electron-builder config
├── package.json                 # Modified — add electron deps & scripts
└── tsconfig.electron.json       # NEW — TypeScript config for electron/
```

---

## Этапы реализации

### Этап 0: Подготовка (не ломая web-версию)

**0.1. Переменная окружения `IS_ELECTRON`**

Добавить проверку `process.env.IS_ELECTRON === 'true'` для условного поведения. Не менять существующую логику — только добавить ветвления где нужно.

**0.2. Абстракция путей к данным**

Сейчас:
```typescript
// src/utils/fileUtils.ts
getDataDir() → process.env.DATA_DIR || join(process.cwd(), 'data')

// src/libs/database.ts
DATABASE_PATH → process.env.DATABASE_PATH || join(process.cwd(), 'data', 'library.db')
```

Добавить определение Electron-специфичных путей:
```typescript
function getDataDir(): string {
  if (process.env.IS_ELECTRON === 'true') {
    // Electron: данные в %APPDATA%/book-lib/
    return process.env.ELECTRON_DATA_DIR || join(process.cwd(), 'data');
  }
  return process.env.DATA_DIR || join(process.cwd(), 'data');
}
```

`ELECTRON_DATA_DIR` будет устанавливаться main process при старте через `app.getPath('userData')`.

**0.3. Опциональный auth**

Текущие файлы:
- `src/libs/requireAuth.ts` — middleware для API routes
- `src/libs/requireAdmin.ts` — проверка admin
- `src/middleware.ts` — redirect на login

Модификация `requireAuth.ts`:
```typescript
export async function requireAuth(request: NextRequest) {
  // В Electron — всегда авторизован как admin
  if (process.env.IS_ELECTRON === 'true') {
    return { userId: 1, username: 'admin' };
  }
  // ... existing JWT logic
}
```

Модификация `src/middleware.ts`:
```typescript
export function middleware(request: NextRequest) {
  // В Electron — не проверять auth
  if (process.env.IS_ELECTRON === 'true') {
    return NextResponse.next();
  }
  // ... existing redirect logic
}
```

**Файлы для изменения:**
- `src/utils/fileUtils.ts` — getDataDir()
- `src/libs/database.ts` — путь к БД
- `src/libs/requireAuth.ts` — bypass auth
- `src/libs/requireAdmin.ts` — bypass admin check
- `src/middleware.ts` — bypass redirect

---

### Этап 1: Next.js standalone build

**1.1. Конфигурация Next.js**

`next.config.mjs`:
```javascript
const nextConfig = {
  output: process.env.BUILD_ELECTRON ? 'standalone' : undefined,
  reactStrictMode: true,
  serverExternalPackages: ['pdfjs-dist', 'better-sqlite3', '7zip-bin', 'node-7z'],
  serverSourceMaps: false,
};
```

**1.2. Проверка standalone сборки**

```bash
BUILD_ELECTRON=1 pnpm build
```

Результат: `.next/standalone/` — самодостаточный сервер (~20 МБ без native модулей).

Проверить что входит:
- `.next/standalone/server.js` — точка входа
- `.next/standalone/node_modules/` — минимальные зависимости
- `.next/static/` — клиентские ассеты (нужно скопировать в standalone)
- `public/` — статика (нужно скопировать)

**1.3. Тест standalone сервера**

```bash
cd .next/standalone
cp -r ../.next/static .next/static
cp -r ../../public public
node server.js
```

Убедиться что всё работает на `http://localhost:3000`.

**Проблемы на этом этапе:**
- `foliate-js` (file: dependency) — проверить что попадает в standalone
- `public/pdfjs/` — проверить копирование
- native модули — проверить что better-sqlite3 работает

---

### Этап 2: Electron main process

**2.1. Установка зависимостей**

```bash
pnpm add -D electron electron-builder @electron/rebuild
pnpm add electron-serve get-port-please
```

**2.2. TypeScript конфигурация**

`tsconfig.electron.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "commonjs",
    "moduleResolution": "node",
    "outDir": "electron-dist",
    "rootDir": "electron",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true
  },
  "include": ["electron/**/*.ts"]
}
```

**2.3. Main process — `electron/main.ts`**

Ответственность:
1. Определить пути (userData, standalone server)
2. Установить env переменные (`IS_ELECTRON`, `ELECTRON_DATA_DIR`, `DATABASE_PATH`, `PORT`)
3. Запустить Next.js standalone server
4. Создать BrowserWindow
5. Загрузить `http://localhost:<port>`
6. Настроить tray icon
7. Обработать закрытие (minimize to tray или exit)

```typescript
import { app, BrowserWindow, Menu, Tray } from 'electron';
import { getPortPlease } from 'get-port-please';
import { spawn } from 'child_process';
import path from 'path';

const isDev = !app.isPackaged;

let mainWindow: BrowserWindow | null = null;
let serverProcess: ReturnType<typeof spawn> | null = null;
let tray: Tray | null = null;

async function startServer(port: number): Promise<void> {
  const serverPath = isDev
    ? path.join(__dirname, '..', '.next', 'standalone', 'server.js')
    : path.join(process.resourcesPath, 'standalone', 'server.js');

  const dataDir = isDev
    ? path.join(__dirname, '..', 'data')
    : path.join(app.getPath('userData'), 'data');

  const env = {
    ...process.env,
    PORT: String(port),
    HOSTNAME: '127.0.0.1',
    IS_ELECTRON: 'true',
    ELECTRON_DATA_DIR: dataDir,
    DATABASE_PATH: path.join(dataDir, 'library.db'),
    DATA_DIR: dataDir,
    JWT_SECRET: 'electron-local-secret',
    NODE_ENV: 'production',
  };

  return new Promise((resolve, reject) => {
    serverProcess = spawn(process.execPath, [serverPath], { env, stdio: 'pipe' });

    serverProcess.stdout?.on('data', (data: Buffer) => {
      const msg = data.toString();
      if (msg.includes('Ready') || msg.includes('started')) {
        resolve();
      }
    });

    serverProcess.on('error', reject);

    // Fallback: resolve after timeout
    setTimeout(resolve, 5000);
  });
}

async function createWindow(port: number) {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    title: 'Book Library',
    icon: path.join(__dirname, '..', 'resources', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadURL(`http://127.0.0.1:${port}`);

  // Hide menu bar
  mainWindow.setMenuBarVisibility(false);

  mainWindow.on('close', (e) => {
    // Minimize to tray instead of closing
    e.preventDefault();
    mainWindow?.hide();
  });
}

app.whenReady().then(async () => {
  const port = await getPortPlease({ port: 3456, portRange: [3456, 3500] });

  await startServer(port);
  await createWindow(port);

  // Tray icon setup...
});

app.on('before-quit', () => {
  serverProcess?.kill();
});
```

**2.4. Preload script — `electron/preload.ts`**

Минимальный, для возможного IPC в будущем:
```typescript
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  // Можно добавить: openFile, selectDirectory, etc.
});
```

**2.5. Tray icon — `electron/tray.ts`**

```typescript
export function createTray(mainWindow: BrowserWindow): Tray {
  const tray = new Tray(iconPath);
  const menu = Menu.buildFromTemplate([
    { label: 'Открыть', click: () => mainWindow.show() },
    { type: 'separator' },
    { label: 'Выход', click: () => { app.quit(); } },
  ]);
  tray.setContextMenu(menu);
  tray.on('double-click', () => mainWindow.show());
  return tray;
}
```

---

### Этап 3: Native модули

**3.1. Rebuild better-sqlite3 для Electron**

```json
// package.json
{
  "scripts": {
    "postinstall": "electron-rebuild -f -w better-sqlite3"
  }
}
```

Или использовать `@electron/rebuild` явно в скрипте сборки.

**3.2. asarUnpack для native модулей**

```yaml
# electron-builder.yml
asarUnpack:
  - "**/node_modules/better-sqlite3/**"
  - "**/node_modules/sharp/**"
  - "**/node_modules/7zip-bin/**"
  - "**/*.node"
```

Native .node файлы не могут загружаться из ASAR архива — их нужно распаковать.

**3.3. sharp — оценить необходимость**

Sharp используется минимально (или не используется активно). Варианты:
- Если используется только при импорте — оставить, но тщательно протестировать
- Если не критичен — заменить на `jimp` (pure JS) или убрать
- asarUnpack обязателен: `**/node_modules/sharp/**` + `**/node_modules/@img/**`

**3.4. 7zip-bin — путь к бинарнику**

`7zip-bin` хранит `7za.exe` в `node_modules/7zip-bin/`. После упаковки путь меняется. Нужно:
- asarUnpack для `7zip-bin`
- Проверить что `node-7z` находит бинарник по новому пути
- Возможно потребуется явно передавать путь к 7za.exe

---

### Этап 4: electron-builder конфигурация

**4.1. `electron-builder.yml`**

```yaml
appId: com.booklib.app
productName: Book Library
copyright: Copyright © 2024-2026

directories:
  buildResources: resources
  output: dist-electron

files:
  - electron-dist/**/*
  - .next/standalone/**/*
  - .next/static/**/*
  - public/**/*
  - foliate-js/**/*

extraResources:
  - from: .next/standalone
    to: standalone
    filter:
      - "**/*"
  - from: .next/static
    to: standalone/.next/static
    filter:
      - "**/*"
  - from: public
    to: standalone/public
    filter:
      - "**/*"

asarUnpack:
  - "**/node_modules/better-sqlite3/**"
  - "**/node_modules/sharp/**"
  - "**/node_modules/7zip-bin/**"
  - "**/*.node"

win:
  target:
    - target: nsis
      arch: [x64]
    - target: portable
      arch: [x64]
  icon: resources/icon.ico

nsis:
  oneClick: false
  allowToChangeInstallationDirectory: true
  perMachine: false
  artifactName: "${productName}-Setup-${version}.${ext}"

portable:
  artifactName: "${productName}-Portable-${version}.${ext}"
```

**4.2. Скрипты сборки в `package.json`**

```json
{
  "scripts": {
    "dev": "next dev",
    "build": "next build",
    "start": "next start",

    "electron:dev": "tsc -p tsconfig.electron.json && cross-env IS_ELECTRON=true electron electron-dist/main.js",
    "electron:build": "cross-env BUILD_ELECTRON=1 next build && tsc -p tsconfig.electron.json",
    "electron:pack": "pnpm electron:build && electron-builder --win --x64",
    "electron:portable": "pnpm electron:build && electron-builder --win --x64 --config.win.target=portable"
  }
}
```

---

### Этап 5: Data migration и первый запуск

**5.1. Инициализация данных при первом запуске**

При первом запуске Electron-версии:
- `%APPDATA%/book-lib/data/` не существует
- Нужно создать директорию
- Запустить миграции БД (создание таблиц)
- Создать пользователя admin автоматически

В `electron/main.ts`:
```typescript
import { mkdirSync, existsSync } from 'fs';

function ensureDataDir(dataDir: string) {
  const dirs = [dataDir, path.join(dataDir, 'covers'), path.join(dataDir, 'materials')];
  for (const dir of dirs) {
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
  }
}
```

Миграции и seed — через API endpoint или при старте сервера (существующий `getDb()` уже создаёт таблицы при первом обращении).

**5.2. Автосоздание admin пользователя**

При `IS_ELECTRON=true` — если таблица `users` пуста, создать:
```
username: admin, password: admin (или без пароля)
```

Добавить в `src/libs/database.ts` после инициализации таблиц.

---

### Этап 6: UI-адаптация для десктопа

**6.1. Определение Electron-контекста на клиенте**

```typescript
// src/utils/isElectron.ts
export const isElectron = typeof window !== 'undefined'
  && window.electronAPI?.isElectron === true;
```

**6.2. Скрыть auth UI**

- Скрыть кнопку "Войти" / страницу логина
- Скрыть настройки пользователей в admin panel (опционально)

**6.3. Title bar**

Варианты:
- Стандартный Windows title bar (по умолчанию) — проще, нативнее
- Custom frameless title bar — красивее, но больше работы

Рекомендация: начать со стандартного.

**6.4. Splash screen (опционально)**

Пока Next.js сервер стартует (2-5 секунд):
- Показать окно-заставку с логотипом
- Скрыть после загрузки main window

---

### Этап 7: Тестирование

**7.1. Чеклист**

- [ ] Standalone сборка Next.js работает (`node server.js`)
- [ ] better-sqlite3 работает после electron-rebuild
- [ ] БД создаётся в правильной директории (`%APPDATA%/book-lib/data/`)
- [ ] Импорт книг работает (INPX, filesystem)
- [ ] Чтение EPUB/FB2 через foliate-js
- [ ] Чтение PDF через pdfjs-dist
- [ ] Обложки отображаются
- [ ] 7zip-bin находит 7za.exe в упакованном приложении
- [ ] sharp (если используется) работает в упакованном виде
- [ ] Tray icon работает (свернуть, развернуть, выход)
- [ ] Portable exe запускается без установки
- [ ] NSIS installer устанавливает и запускает
- [ ] Данные сохраняются между перезапусками
- [ ] Несколько экземпляров не конфликтуют (single instance lock)

**7.2. Single instance lock**

```typescript
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    mainWindow?.show();
    mainWindow?.focus();
  });
}
```

---

### Этап 8: Упаковка и дистрибуция

**8.1. Ожидаемый размер**

| Компонент | Размер |
|---|---|
| Electron (Chromium + Node.js) | ~180 МБ |
| Next.js standalone | ~20 МБ |
| Static assets (.next/static + public) | ~15 МБ |
| better-sqlite3 (unpacked) | ~8 МБ |
| sharp + @img (unpacked) | ~19 МБ |
| 7zip-bin (unpacked) | ~3 МБ |
| foliate-js | ~13 МБ |
| pdfjs-dist (в standalone) | ~15 МБ |
| **Итого (без сжатия)** | **~270-300 МБ** |
| **NSIS installer** | **~90-110 МБ** |
| **Portable exe** | **~100-120 МБ** |

**8.2. Варианты дистрибуции**

1. **NSIS installer** — стандарт для Windows. Установка в Program Files, ярлыки, деинсталлятор.
2. **Portable exe** — один файл, распаковывается во временную папку. Данные рядом с exe или в AppData.
3. **ZIP архив** — папка с exe и файлами. Самый простой.

**8.3. Автообновления (будущее)**

`electron-updater` + GitHub Releases:
- Публикация .exe + latest.yml на GitHub Releases
- Приложение проверяет обновления при старте
- Скачивает и устанавливает в фоне

Не включать в первую версию — добавить после стабилизации.

---

## Порядок работ (приоритет)

| # | Задача | Зависит от | Оценка сложности |
|---|--------|-----------|-----------------|
| 0.1 | ENV переменная IS_ELECTRON | — | Тривиально |
| 0.2 | Абстракция путей к данным | — | Просто |
| 0.3 | Опциональный auth | — | Просто |
| 1.1 | output: standalone в next.config | — | Тривиально |
| 1.2 | Тест standalone сборки | 1.1 | Средне (отладка путей) |
| 2.1 | Установка Electron deps | — | Тривиально |
| 2.2 | tsconfig.electron.json | — | Тривиально |
| 2.3 | Main process (main.ts) | 1.2, 2.1 | Средне |
| 2.4 | Preload script | 2.3 | Просто |
| 2.5 | Tray icon | 2.3 | Просто |
| 3.1 | electron-rebuild (better-sqlite3) | 2.1 | Средне (отладка) |
| 3.2 | asarUnpack config | 3.1 | Просто |
| 3.3 | sharp проверка | 3.2 | Средне |
| 3.4 | 7zip-bin пути | 3.2 | Просто |
| 4.1 | electron-builder.yml | 3.x | Средне |
| 4.2 | Build scripts | 4.1 | Просто |
| 5.1 | Data dir initialization | 2.3 | Просто |
| 5.2 | Auto-create admin | 5.1 | Просто |
| 6.1 | isElectron на клиенте | 2.4 | Тривиально |
| 6.2 | Скрыть auth UI | 6.1 | Просто |
| 7 | Тестирование | Всё выше | Долго |
| 8 | Финальная сборка | 7 | Просто |

---

## Риски и митигация

| Риск | Вероятность | Влияние | Митигация |
|------|------------|---------|-----------|
| better-sqlite3 не собирается под Electron Node.js | Средняя | Блокер | Использовать `@electron/rebuild`, зафиксировать версии |
| sharp не работает в упакованном виде | Высокая | Средне | Заменить на jimp или убрать (не критичен) |
| foliate-js не находит свои модули | Низкая | Высоко | Проверить пути, добавить в extraResources |
| standalone build не включает все файлы | Средняя | Высоко | `outputFileTracingIncludes` в next.config |
| Порт занят | Низкая | Низко | `get-port-please` с диапазоном |
| ASAR + native модули конфликт | Средняя | Блокер | asarUnpack для всех .node файлов |
| Размер > 300 МБ | Низкая | Низко | Приемлемо для десктоп-приложения |

---

## Что НЕ менять

- Существующий web-режим должен работать как раньше
- Все изменения в src/ — через условные ветвления `IS_ELECTRON`
- Структура БД — без изменений
- API routes — без изменений (только auth bypass)
- Компоненты reader — без изменений
