# Восстановление изображений в FB2 (restoreImages) при чтении из архивов

## Обзор

Функционал `restoreImages` отвечает за восстановление изображений (обложек и иллюстраций) из отдельных ZIP-архивов при извлечении FB2-книг из коллекции INPX. Этот механизм используется в OPDS-сервере, при чтении книг и при экспорте.

## Архитектура хранения изображений

### Структура коллекции INPX

Коллекция FLibrary хранит изображения отдельно от FB2-файлов в специальных ZIP-архивах:

```
collection/
├── books/
│   ├── archive1.7z          # Основные архивы с FB2 файлами
│   └── archive2.7z
├── covers/                   # Архивы с обложками
│   ├── archive1.zip         # Обложки для книг из archive1.7z
│   └── archive2.zip
└── images/                   # Архивы с иллюстрациями
    ├── archive1.zip         # Иллюстрации для книг из archive1.7z
    └── archive2.zip
```

### Константы путей (books-fnd-master/Constant.h)

```cpp
namespace HomeCompa::Global
{
    constexpr auto COVER    = "cover";      // Имя файла обложки
    constexpr auto IMAGE    = "image";      // Префикс файлов иллюстраций
    constexpr auto COVERS   = "covers";     // Директория с обложками
    constexpr auto IMAGES   = "images";     // Директория с иллюстрациями
    constexpr auto PICTURES = "pictures";   // Альтернативная директория
}
```

## Ключевые компоненты

### 1. Функция `PrepareToExport` (ImageRestore.cpp)

**Сигнатура:**
```cpp
QByteArray PrepareToExport(
    QIODevice& input,
    const QString& folder,
    const QString& fileName,
    const std::shared_ptr<const ISettings>& settings = {},
    std::unique_ptr<const ExtractedBook> metadataReplacement = {}
);
```

**Назначение:** Извлекает FB2 из архива, восстанавливает изображения и встраивает их обратно в FB2 файл.

**Алгоритм работы:**

```
┌─────────────────────────────────────────────────────────────┐
│                   PrepareToExport                            │
└─────────────────────────────────────────────────────────────┘
                            │
                            ▼
        ┌───────────────────────────────────────┐
        │  ExtractBookImages()                  │
        │  - Извлечение обложек из covers/*.zip │
        │  - Извлечение иллюстраций из          │
        │    images/*.zip                       │
        └───────────────────────────────────────┘
                            │
                            ▼
        ┌───────────────────────────────────────┐
        │  SaxPrinter (XML парсер)              │
        │  - Парсит FB2 как XML                 │
        │  - Находит теги <binary id="...">     │
        │  - Вставляет base64 изображений       │
        └───────────────────────────────────────┘
                            │
                            ▼
        ┌───────────────────────────────────────┐
        │  Возврат модифицированного FB2        │
        └───────────────────────────────────────┘
```

### 2. Функция `ExtractBookImages`

**Сигнатура:**
```cpp
void ExtractBookImages(
    const QString& folder,
    const QString& fileName,
    const ExtractBookImagesCallback& callback,
    const std::shared_ptr<const ISettings>& settings = {}
);
```

**Алгоритм:**

1. **Извлечение обложки** (`ExtractBookImagesCoverImpl`):
   - Проверяет настройки `Export::REMOVE_COVER_KEY`
   - Ищет архивы: `covers/{bookBaseName}.zip`, `covers/{bookBaseName}.7z`
   - Извлекает файл `cover` из архива
   - Применяет конвертацию в оттенки серого если `Export::GRAYSCALE_COVER_KEY`

2. **Извлечение иллюстраций** (`ExtractBookImagesImagesImpl`):
   - Проверяет настройки `Export::REMOVE_IMAGES_KEY`
   - Ищет архивы: `images/{bookBaseName}.zip`, `images/{bookBaseName}.7z`
   - Извлекает все файлы с префиксом `{bookBaseName}/`
   - Применяет конвертацию в оттенки серого если `Export::GRAYSCALE_IMAGES_KEY`

### 3. Класс `SaxPrinter`

Наследуется от `SaxParser`, реализует потоковую обработку XML.

**Ключевые методы:**

| Метод | Назначение |
|-------|------------|
| `OnStartElement` | Обработка открывающих тегов. При нахождении `<binary>` вставляет изображение |
| `OnEndElement` | Обработка закрывающих тегов. Добавляет `program-used` и недостающие изображения |
| `OnCharacters` | Обработка текстового содержимого |
| `WriteImage` | Вставка base64 изображения в поток |
| `WriteImages` | Добавление всех неизрасходованных изображений в конец файла |

## Точки вызова restoreImages

### 1. OPDS Server (NoSqlRequester.cpp)

```cpp
// Строка 30-49
QByteArray Decompress(const QString& path, const QString& archive, 
                      const QString& fileName, const bool restoreImages)
{
    const Zip  unzip(path + "/" + archive);
    const auto stream = unzip.Read(fileName);
    
    if (!restoreImages)
        return stream->GetStream().readAll();  // Без восстановления

    QByteArray data;
    {
        QBuffer buffer(&data);
        buffer.write(Util::PrepareToExport(
            stream->GetStream(), 
            path + "/" + archive, 
            fileName
        ));
    }
    return data;
}
```

**Использование:**
- `GetBook(bookId, restoreImages=true)` - получение книги с восстановленными изображениями
- `GetBookZip(bookId, restoreImages=true)` - получение книги в ZIP с восстановленными изображениями

### 2. ReaderController.cpp (Чтение книг)

```cpp
// Строки 56-114
auto temporaryDir = Extract(*settings, *logicFactory, archive, fileName, error);

// Внутри Extract():
if (Zip::IsArchive(fileName))
{
    // Вложенный архив - рекурсивное извлечение
    const Zip subZip(stream->GetStream());
    file.write(Util::PrepareToExport(subStream->GetStream(), archive, fileName));
}
else
{
    // Простой файл
    file.write(Util::PrepareToExport(stream->GetStream(), archive, fileName));
}
```

### 3. BooksExtractor.cpp (Массовое извлечение)

```cpp
auto bytes = PrepareToExport(
    input, 
    folder, 
    book.file, 
    settings, 
    exportHelper.GetMetadataReplacement(book)
);
```

**Особенность:** Поддержка замены метаданных (автор, название, серия) через `metadataReplacement`.

### 4. InpxGenerator.cpp (Переиндексация)

```cpp
auto bytes = Util::PrepareToExport(input->GetStream(), folder, fileName);
```

Используется при очистке и переиндексации коллекции.

### 5. ArchiveParser.cpp (Парсинг аннотаций)

```cpp
// Парсинг FB2 для извлечения аннотации с изображениями
```

## Настройки пользователя

В файле `books-fnd-master/Constant.h` определены ключи настроек:

```cpp
namespace HomeCompa::Export
{
    constexpr auto GRAYSCALE_COVER_KEY  = "ui/Export/GrayscaleCover";   // Обложки в Ч/Б
    constexpr auto GRAYSCALE_IMAGES_KEY = "ui/Export/GrayscaleImages";  // Иллюстрации в Ч/Б
    constexpr auto REMOVE_COVER_KEY     = "ui/Export/RemoveCover";      // Удалить обложки
    constexpr auto REMOVE_IMAGES_KEY    = "ui/Export/RemoveImages";     // Удалить иллюстрации
}
```

## Конвертация в оттенки серого

Функция `ConvertToGrayscale` (ImageRestore.cpp):

```cpp
void ConvertToGrayscale(QByteArray& srcImageBody, const int quality)
{
    const auto pixmap = Decode(srcImageBody);
    if (pixmap.isNull())
        return;

    auto image = pixmap.toImage();
    
    if (image.pixelFormat().alphaUsage() == QPixelFormat::AlphaUsage::IgnoresAlpha)
    {
        // Без альфа-канала
        image.convertTo(QImage::Format::Format_Grayscale8);
    }
    else
    {
        // С сохранением альфа-канала
        QImage alpha(image.width(), image.height(), QImage::Format::Format_Grayscale8);
        for (auto h = 0, H = image.height(); h < H; ++h)
        {
            auto* alphaBytes = alpha.scanLine(h);
            for (auto w = 0, W = image.width(); w < W; ++w, ++alphaBytes)
                *alphaBytes = static_cast<uchar>(qAlpha(image.pixel(w, h)));
        }
        image.convertTo(QImage::Format::Format_Grayscale8);
        image.setAlphaChannel(alpha);
    }

    QByteArray result;
    QBuffer imageOutput(&result);
    image.save(&imageOutput, PNG, quality);  // quality: 50 для обложек, 25 для иллюстраций
    srcImageBody = std::move(result);
}
```

## Обработка ошибок

1. **Архив не найден:** Если архивы `covers/` или `images/` не существуют, FB2 возвращается без изменений
2. **Изображение не найдено:** В лог пишется предупреждение, файл продолжается без этого изображения
3. **Ошибка парсинга XML:** Если `SaxPrinter.HasError()` возвращает `true`, оригинальный поток возвращается без изменений
4. **Пустые изображения:** Если все архивы пустые, читается оригинальный поток

## Пример потока данных

```
Пользователь запрашивает книгу через OPDS
                    │
                    ▼
    ┌───────────────────────────────────┐
    │  NoSqlRequester::GetBook()        │
    │  restoreImages = true             │
    └───────────────────────────────────┘
                    │
                    ▼
    ┌───────────────────────────────────┐
    │  Decompress()                     │
    │  - Открывает archive1.7z          │
    │  - Читает book123.fb2             │
    └───────────────────────────────────┘
                    │
                    ▼
    ┌───────────────────────────────────┐
    │  PrepareToExport()                │
    └───────────────────────────────────┘
            │                    │
            ▼                    ▼
    ┌─────────────────┐  ┌─────────────────┐
    │  covers/        │  │  images/        │
    │  archive1.zip   │  │  archive1.zip   │
    │  → cover        │  │  → book123/     │
    └─────────────────┘  │     img1.jpg    │
                         │     img2.png    │
                         └─────────────────┘
                                │
                                ▼
                    ┌───────────────────────────┐
                    │  SaxPrinter вставляет     │
                    │  base64 в <binary> теги   │
                    └───────────────────────────┘
                                │
                                ▼
                    ┌───────────────────────────┐
                    │  Возврат FB2 с            │
                    │  встроенными изображениями│
                    └───────────────────────────┘
```

## Зависимости

Файлы реализации находятся в подмодулях проекта:

```
src/util/                          # Основной код утилит
├── ImageRestore.h                 # Заголовочный файл PrepareToExport
├── ImageRestore.cpp               # Реализация восстановления изображений
├── ImageUtil.h/.cpp               # Утилиты изображений (Decode, Recode, HasAlpha)
├── BookUtil.h/.cpp                # Структуры извлечённых книг
└── xml/                           # XML парсер (SaxParser, XmlWriter)

books-fnd-master/                  # Внешняя библиотека (подмодуль)
├── Constant.h                     # Константы (Global::COVERS, Export::*)
├── util/
│   ├── SaxParser.h/.cpp           # Базовый XML SAX парсер
│   └── XmlWriter.h/.cpp           # XML писатель
├── zip/
│   └── zip.h                      # Интерфейс работы с ZIP/7z архивами
└── fnd/
    └── IsOneOf.h                  # Утилита проверки принадлежности
```

Для полной функциональности необходимо инициализировать подмодули:
```bash
git submodule update --init --recursive
```

## Отличия от стандартного извлечения

| Режим | restoreImages = false | restoreImages = true |
|-------|----------------------|---------------------|
| Скорость | Быстро | Медленнее (парсинг XML) |
| Размер | Меньше (ссылки на изображения) | Больше (base64 внутри) |
| Совместимость | Требует внешних архивов | Полностью автономный FB2 |
| Использование | Внутренний просмотр | Экспорт, OPDS, отправка |

## Производительность

Оптимизации:
1. **Ранний выход:** Если архивы с изображениями не найдены, возвращается оригинальный поток
2. **Кэширование:** Изображения загружаются в память один раз (`Covers = std::unordered_map<QString, QByteArray>`)
3. **Потоковая обработка:** XML парсится по мере чтения, не требуется загрузка всего файла
4. **Пропуск обработанных:** Изображения удаляются из мапы после вставки (`m_covers.erase(it)`)

## Будущие улучшения

1. **Кэширование результатов:** Кэширование восстановленных FB2 для часто запрашиваемых книг
2. **Ленивая загрузка:** Вставка изображений только по запросу клиента
3. **Сжатие изображений:** Автоматическая оптимизация размера изображений для OPDS
4. **Параллельная обработка:** Асинхронное извлечение изображений для массового экспорта
