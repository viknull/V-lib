# Настройки читалки

Компоненты настроек читалки, созданные по аналогии с проектом readest.

## Структура

### Типы (`src/types/index.ts`)

Добавлены новые типы для настроек читалки:

- `ReaderViewSettings` - настройки отображения книги (шрифты, отступы, цвета, поведение)
- `ReaderSettings` - общие настройки читалки
- `ThemeMode` - режим темы (light/dark/auto)
- `WritingMode` - режим письма (horizontal/vertical/rtl)
- `TTSHighlightStyle` - стиль подсветки TTS

### Store (`src/store/readerSettingsStore.ts`)

Zustand store для управления настройками читалки:

- **Глобальные настройки**: тема, цвет темы, глобальные настройки просмотра
- **Настройки для книги**: индивидуальные настройки для каждой книги
- **Автосохранение**: все настройки сохраняются в localStorage
- **Сброс настроек**: возможность сброса отдельных панелей или всех настроек

### Хук (`src/hooks/useReaderSettings.ts`)

Хук для управления настройками в компонентах:

```typescript
const {
  viewSettings,
  themeMode,
  themeColor,
  setViewRef,
  updateSetting,
  applyAllSettings,
  openSettingsDialog,
  closeSettingsDialog,
  isSettingsDialogOpen,
  setThemeMode,
  setThemeColor,
} = useReaderSettings(bookId);
```

### Компоненты

#### `SettingsDialog.tsx`
Главный диалог настроек с вкладками:
- **Шрифт** - размер, семейство, жирность
- **Отступы** - поля, интервалы, макет
- **Цвет** - тема, цвет фона, инверсия изображений
- **Поведение** - прокрутка, клики, анимации

#### `FontPanel.tsx`
Настройки шрифтов:
- Размер шрифта (8-120px)
- Минимальный размер
- Жирность (100-900)
- Семейство шрифтов (Serif/Sans-serif/Monospace)
- Выбор конкретных шрифтов для каждого семейства

#### `LayoutPanel.tsx`
Настройки макета:
- Отступ абзаца (0-4em)
- Межстрочный интервал (1.0-3.0)
- Интервал между словами/буквами
- Выключка по ширине
- Перенос слов
- Поля страницы (верх/низ/лево/право)
- Макс. количество колонок
- Макс. ширина строки

#### `ColorPanel.tsx`
Настройки цветов:
- Режим темы (Светлая/Тёмная/Авто)
- Цвет темы (Стандарт/Сепия/Зелёный/Синий)
- Инверсия изображений в тёмной теме
- Переопределение цветов книги
- Подсветка кода

#### `ControlPanel.tsx`
Настройки поведения:
- Режим прокрутки
- Непрерывная прокрутка
- Клик для перелистывания
- Анимация перелистывания
- Отображение шапки/подвала
- Разрешить JavaScript

#### Вспомогательные компоненты
- `NumberInput.tsx` - ввод чисел с кнопками +/-
- `Select.tsx` - выпадающий список

## Использование

### В FoliateViewer

```typescript
import { useReaderSettings } from '@/hooks/useReaderSettings';
import SettingsDialog from '@/components/reader/SettingsDialog';

export default function FoliateViewer({ book }) {
  const {
    viewSettings,
    setViewRef,
    applyAllSettings,
    isSettingsDialogOpen,
    openSettingsDialog,
    closeSettingsDialog,
  } = useReaderSettings(book.id!.toString());

  // Применить настройки после загрузки книги
  useEffect(() => {
    if (viewRef.current) {
      applyAllSettings();
    }
  }, [viewSettings, applyAllSettings]);

  return (
    <div>
      {/* Кнопка настроек */}
      <button onClick={() => openSettingsDialog(book.id!.toString())}>
        <MdSettings />
      </button>
      
      {/* Диалог настроек */}
      <SettingsDialog
        bookId={book.id!.toString()}
        isOpen={isSettingsDialogOpen}
        onClose={closeSettingsDialog}
      />
    </div>
  );
}
```

### Обновление настроек

```typescript
// Обновить отдельную настройку
updateSetting('defaultFontSize', 18);
updateSetting('scrolled', true);
updateSetting('themeMode', 'dark');

// Изменить тему
setThemeMode('dark');
setThemeColor('sepia');
```

## Хранение настроек

Все настройки сохраняются в `localStorage` в ключе `reader-settings`:

```json
{
  "themeMode": "auto",
  "themeColor": "default",
  "globalViewSettings": { ... },
  "bookSettings": {
    "book-id-1": { ... },
    "book-id-2": { ... }
  }
}
```

## Особенности

1. **Автосохранение**: Любое изменение настройки сразу сохраняется в localStorage
2. **Глобальные и индивидуальные**: Настройки могут применяться ко всем книгам или только к текущей
3. **Автоматическое применение**: Изменения сразу применяются к читалке
4. **Сброс настроек**: Можно сбросить настройки отдельной панели или все настройки
5. **Тёмная тема**: Автоматическое определение системной темы и переключение

## Совместимость с readest

Компоненты созданы по аналогии с readest и используют схожую структуру:
- Те же категории настроек (Font, Layout, Color, Control)
- Похожие значения по умолчанию
- Аналогичное сохранение и применение настроек
