# Быстрый старт для тестирования оптимизаций

## 🚀 Запуск

```bash
# В директории library
npm start
```

После запуска откройте в браузере:

### Тестовая страница оптимизаций
```
http://localhost:9000/debug/test-optimizations.html
```

### Страница профилирования (с включенным profiler)
```
http://localhost:9000/debug/test-optimizations.html?profile
```

### Стандартные тесты
```
http://localhost:9000/tests
```

### Примеры использования
```
http://localhost:9000/examples.html
```

---

## 📊 Что проверять

### 1. Сравнение форматов

На странице `test-optimizations.html`:
1. Выберите файл (например, `assets/big-scanned-page.djvu`)
2. Нажмите **"📈 Сравнение форматов"**
3. Сравните размеры PNG vs WebP vs AVIF

**Ожидаемый результат:**
- WebP на 25-35% меньше PNG
- AVIF еще на 20-30% меньше WebP

### 2. Профилирование производительности

1. Откройте `test-optimizations.html?profile`
2. Нажмите **"📊 Профилирование: OFF"** (включится)
3. Нажмите **"▶ Запустить тест"**
4. После завершения нажмите **"📊 Профилирование: ON"** (выключится)
5. Проверьте консоль браузера (F12) — там будет отчет

**Ожидаемый результат:**
- `blob.create`: 200-300ms (вместо 400-450ms)
- `jb2.rasterize`: 50-80ms (вместо 120-150ms)
- `iw44.getImage`: 150-250ms (вместо 300-400ms)

### 3. Визуальная проверка

1. Откройте любой djvu файл через стандартное приложение
2. Проверьте что изображения отображаются корректно
3. Проверьте что цвета не искажены
4. Проверьте повороты (90°, 180°, 270°)

---

## 🐛 Отладка

### Включить debug логирование

```javascript
// В консоли браузера
DjVu.IS_DEBUG = true;
```

После этого в консоли будут показываться замеры времени для каждой операции.

### Проверить поддержку форматов

```javascript
// В консоли браузера
console.log('WebP:', document.createElement('canvas').toDataURL('image/webp').startsWith('data:image/webp'));
console.log('AVIF:', document.createElement('canvas').toDataURL('image/avif').startsWith('data:image/avif'));
```

### Проверить размер Blob

```javascript
// После создания страницы
const page = await doc.getPage(0);
const png = await page.createPngObjectUrl({ format: 'png' });
const webp = await page.createPngObjectUrl({ format: 'webp' });

console.log('PNG:', png.byteLength, 'bytes');
console.log('WebP:', webp.byteLength, 'bytes');
console.log('Economy:', Math.round((1 - webp.byteLength / png.byteLength) * 100) + '%');
```

---

## 📈 Метрики для сравнения

### До оптимизаций (ориентировочно)

| Файл | Страница | PNG размер | Время рендера |
|------|----------|------------|---------------|
| boy.djvu | 1 | ~50 KB | ~100ms |
| colorbook.djvu | 1 | ~200 KB | ~300ms |
| big-scanned-page.djvu | 1 | ~5 MB | ~2500ms |

### После оптимизаций (ожидаемое)

| Файл | Страница | WebP размер | Экономия | Время рендера |
|------|----------|-------------|----------|---------------|
| boy.djvu | 1 | ~35 KB | -30% | ~60ms |
| colorbook.djvu | 1 | ~140 KB | -30% | ~200ms |
| big-scanned-page.djvu | 1 | ~3.2 MB | -36% | ~1500ms |

---

## 🔧 Конфигурация для тестов

### Минимальные требования

- Node.js 14+
- Браузер с поддержкой WebP (Chrome 90+, Firefox 85+, Safari 14+)

### Рекомендуемая конфигурация

- Chrome 120+ (наилучшая производительность)
- 8GB+ RAM
- SSD для быстрых операций с файлами

---

## 📝 Чеклист тестирования

- [ ] Сборка проходит без ошибок (`npm run build`)
- [ ] Тестовая страница открывается
- [ ] WebP создается и отображается
- [ ] PNG fallback работает
- [ ] AVIF определяется (если поддерживается)
- [ ] Размеры Blob меньше чем оригинальный PNG
- [ ] Время рендеринга уменьшилось
- [ ] Цвета отображаются корректно
- [ ] Повороты работают правильно
- [ ] Профилировщик показывает метрики
- [ ] Существующие тесты проходят

---

## 🆘 Решение проблем

### Ошибка "OffscreenCanvas is not defined"

OffscreenCanvas не поддерживается в старых браузерах. Используйте современный браузер.

### WebP не создается

Проверьте поддержку:
```javascript
console.log(document.createElement('canvas').toDataURL('image/webp'));
```
Если начинается с `data:image/png` — WebP не поддерживается.

### Большой размер бандла

Убедитесь что pngjs удален из `node_modules`:
```bash
npm prune
npm run build
```

---

*Документ для быстрого тестирования оптимизаций DjVu.js 2.0*
