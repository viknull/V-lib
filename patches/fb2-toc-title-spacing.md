# Patch: FB2 TOC — склейка заголовков глав

**Файл:** `foliate-js/fb2.js`  
**Функция:** `getElementText`

## Проблема

В FB2 тег `<title>` содержит несколько `<p>` элементов — например, номер и название главы:

```xml
<title>
  <p>Глава 10</p>
  <p>Кровавые звенья</p>
</title>
```

`FB2Converter` преобразует это в HTML:

```html
<header>
  <h1>Глава 10</h1>
  <h1>Кровавые звенья</h1>
</header>
```

Исходная реализация `getElementText` использовала `el.textContent`, который конкатенирует текст всех дочерних узлов **без разделителей**. Блочные элементы (`h1`, `p`) не добавляют пробелов в `textContent`, поэтому в содержании отображалось:

```
Глава 10Кровавые звенья
```

## Исправление

Два независимых места с одной проблемой.

### 1. `getElementText` — используется для заголовков подразделов (subitems TOC)

```js
// было:
const getElementText = el => normalizeWhitespace(el?.textContent)

// стало:
const getElementText = el => {
    if (!el) return ''
    const children = Array.from(el.children)
    const text = children.length
        ? children.map(c => c.textContent).join(' ')
        : el.textContent
    return normalizeWhitespace(text)
}
```

### 2. Построение top-level TOC label — прямой вызов `textContent` минуя `getElementText`

```js
// было:
const title = normalizeWhitespace(
    el.querySelector('.title, .subtitle, p')?.textContent
    ?? (el.classList.contains('title') ? el.textContent : ''))

// стало:
const titleEl = el.querySelector('.title, .subtitle, p')
const title = titleEl
    ? getElementText(titleEl)
    : normalizeWhitespace(el.classList.contains('title') ? el.textContent : '')
```

В обоих случаях: если у элемента есть дочерние элементы (`<h1>`, `<p>`) — их текст соединяется через пробел. Если дочерних нет — поведение прежнее.
