/**
 * Shared filename parser for extracting title and author from book filenames.
 * Used by all extractors (PDF, DjVu, EPUB, etc.) and the filesystem importer.
 */

export interface ParsedFilename {
  title?: string;
  author?: string;
  year?: number;
}

const GENERIC_TITLE_RE =
  /^(?:untitled(?:[-_\s.]*\d+)?|no\s+title|title|document|djvu\s+document|front\s+matter|new\s+document|scan|book)$/i;

const TOOL_OR_SITE_TITLE_RE =
  /^(?:microsoft\s+word|adobe\s+acrobat|abbyy|finereader|scanner|scanwizard|pdfcreator|pdf\s+document)\b/i;

const WATERMARK_TITLE_RE =
  /(?:www\.(?:allitebooks|it-ebooks|ebook3000|дмк)\b|ebook3000\.com|allitebooks\.com|it-ebooks\.info|z-lib\.org|libgen|t\.me\/|@\w{3,}|tlgm|it[_\s-]?boooks?)/i;

const BOILERPLATE_TITLE_RE =
  /(?:чтение\s+издания\s+эбс|любое\s+использование\s+данного\s+файла|условиями\s+лицензии|данный\s+файл\s+предоставлен|скачано\s+с\s+сайта|электронная\s+библиотека|при\s+поддержке\s+литрес)/i;

/**
 * Titles from PDF metadata often contain application names, watermarks or
 * placeholders. They must not beat a filename-derived title or drive dedup.
 */
export function isJunkBookTitle(title: string | null | undefined): boolean {
  if (!title || !title.trim()) return true;
  const s = title.trim();
  const lower = s.toLowerCase();

  if (GENERIC_TITLE_RE.test(s)) return true;
  if (TOOL_OR_SITE_TITLE_RE.test(s)) return true;
  const watermarkMatch = s.match(WATERMARK_TITLE_RE);
  if (watermarkMatch) {
    const prefix = s.slice(0, watermarkMatch.index ?? 0).replace(/[-_.\s]+$/g, '').trim();
    const prefixLetters = (prefix.match(/[а-яёА-ЯЁa-zA-Z0-9]/g) || []).length;
    if (/^www\./i.test(s) || prefixLetters < 4) return true;
  }
  if (BOILERPLATE_TITLE_RE.test(s)) return true;
  if (/^www\.[^\s]+$/i.test(s)) return true;
  if (/^(?:index|contents|table\s+of\s+contents|оглавление|содержание)$/i.test(s)) return true;
  if (/^[0-9a-f]{16,}$/i.test(s) || /^[0-9a-f-]{32,}$/i.test(s)) return true;
  if (/^<[^>]+>$/.test(s)) return true;
  if (lower === 'null' || lower === 'undefined') return true;

  return false;
}

export function isSafeTitleForDedup(title: string | null | undefined): boolean {
  if (isJunkBookTitle(title)) return false;
  const s = title!.trim();
  if (s.length < 4 || s.length > 180) return false;
  if (!/[а-яёА-ЯЁa-zA-Z]/.test(s)) return false;
  if (titleQuality(s) < 35) return false;
  return true;
}

/**
 * Strip file extension from filename (including compound like .fb2.zip)
 */
export function stripExtension(filename: string): string {
  return filename
    .replace(/\.(fb2|epub|djvu?|pdf|mobi|azw3?|cbz|txt|md|doc|docx|rtf|htm|html)(\.(zip|gz|rar))?$/i, '')
    .replace(/\.[^/.]{1,5}$/, '');
}

// Инициалы/сокращённые имена: "И.О.", "Р.В.", "Дж.", "К."
// Поддерживает: одиночные буквы с точкой, двухбуквенные сокращения (Дж.), «и др.»
const INITIALS = /(?:[А-ЯA-Z][а-я]?\.?\s?){1,3}/;

// Автор: "Фамилия И.О." / "Бонч-Бруевич В.Л." / "Тейчман Дж." / "Виленкин Н.Я и др."
const AUTHOR_TOKEN = new RegExp(
  `[А-ЯA-Z][а-яa-z]+(?:[-'][А-Яа-яA-Za-z]+)*\\s+(?:${INITIALS.source}(?:\\s*и др\\.?)?|и др\\.?|ред\\.?)`
);

// Один или несколько авторов через запятую (или через пробел+точку для формата "Зельдович Я.Б. Мышкис А.Д.")
const AUTHORS_COMMA = new RegExp(
  `^(${AUTHOR_TOKEN.source}(?:\\s*,\\s*${AUTHOR_TOKEN.source})*)\\s+-\\s+(.+)$`
);
// Два автора через пробел (без запятой): "Зельдович Я.Б. Мышкис А.Д. - Название"
const AUTHORS_SPACE = new RegExp(
  `^(${AUTHOR_TOKEN.source}\\s+${AUTHOR_TOKEN.source})\\s+-\\s+(.+)$`
);

/**
 * Проверить, является ли строка URL-slug (слова через дефис без пробелов).
 * Примеры: "css-каскадные-таблицы-стилей", "100-примеров-na-si", "sql-server"
 * НЕ слаг: "Бонч-Бруевич" (одна пара), "C/C++" (нет дефисов как разделителей)
 */
function isUrlSlug(s: string): boolean {
  // Нет пробелов, есть 2+ дефиса, содержит только буквы/цифры/дефисы
  if (s.includes(' ')) return false;
  const hyphens = (s.match(/-/g) || []).length;
  if (hyphens < 2) return false;
  // Допускаем только буквы, цифры, дефисы (slug-символы)
  return /^[а-яёА-ЯЁa-zA-Z0-9][а-яёА-ЯЁa-zA-Z0-9-]*[а-яёА-ЯЁa-zA-Z0-9]$/.test(s);
}

/**
 * Преобразовать URL-slug в читаемое название: дефисы → пробелы.
 */
function slugToTitle(s: string): string {
  return s.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Parse a filename stem (no extension) to extract title, author, and year.
 */
export function parseFilename(rawStem: string): ParsedFilename {
  // Предварительная очистка: подчёркивания → пробелы, расширение файла, нормализация пробелов
  let s = rawStem.trim()
    .replace(/_/g, ' ')
    .replace(/\.(pdf|djvu?|epub|fb2|mobi|doc|docx|rtf|txt|htm|html)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  // UUID — не подходит как название
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return {};
  // UUID с дополнениями: "311b6a52-0ac5-4e1c-8737-bfa09322682c-2"
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[-\d]*$/i.test(s)) return {};
  // Только цифры — не подходит
  if (/^\d+$/.test(s)) return {};
  // Только hex-мусор (16+ символов, только [0-9a-f])
  if (/^[0-9a-f]{16,}$/i.test(s)) return {};
  // Хэши с числовым префиксом через пробел (было "_", стало " " после нормализации):
  // "40342 78036114dd181612f8fc12bcd733d837"
  if (/^\d+[\s_][0-9a-f]{24,}$/i.test(s)) return {};
  // Случайные строки: все строчные+цифры, нет пробелов/дефисов, 14+ символов — хэш/ID
  if (/^[a-z0-9]{14,}$/.test(s)) return {};

  let author: string | undefined;
  let year: number | undefined;

  // ── Предварительно убираем серийный числовой префикс (до паттернов) ──
  // Убираем "01. ", "02 - ", "001. " в начале — это номера томов/выпусков, не часть имени автора.
  // Важно: делаем ДО паттернов, чтобы Pattern 6 видел "Автор И.О. - Название" без "01."
  // НЕ убираем: "100 примеров..." (3+ цифры без точки/пробела перед ними — часть title)
  const seriesNumMatch = s.match(/^(\d{1,3})[.\s-]+(?=[А-ЯA-Z(])/);
  if (seriesNumMatch) {
    s = s.slice(seriesNumMatch[0].length).trim();
  }

  // ── Pattern 1: "Автор -- Название [-- Год]" (digrol) ──
  const p1 = s.match(/^(.+?)\s+--\s+(.+?)(?:\s+--\s+((?:19|20)\d{2}))?$/);
  if (p1) {
    const candidateAuthor = p1[1].trim();
    const candidateTitle = p1[2].trim();
    if (candidateAuthor.length <= 60 && !candidateAuthor.includes('--')) {
      author = candidateAuthor;
      s = candidateTitle;
      if (p1[3]) year = parseInt(p1[3]);
    }
  }

  // ── Pattern 2: "(Серия) Автор - Название [(Год)]" ──
  if (!author) {
    const p2 = s.match(/^\([^)]{1,50}\)\s+(.+?)\s+-\s+(.+?)(?:\s+\(((?:19|20)\d{2})\))?$/);
    if (p2) {
      const candidateAuthor = p2[1].trim();
      if (candidateAuthor.length <= 60) {
        author = candidateAuthor;
        s = p2[2].trim();
        if (p2[3]) year = parseInt(p2[3]);
      }
    }
  }

  // ── Pattern 3: "Фамилия И.О. Название слова YYYY" (snake_case, уже нормализован) ──
  if (!author) {
    const p3 = s.match(/^([А-ЯA-Z][а-яa-z]{1,20}) ((?:[А-ЯA-Z]\.){1,3}) (.+?)(?:\s+((?:19|20)\d{2}))?$/);
    if (p3 && !p3[3].includes(' - ') && !p3[3].startsWith('-')) { // не путать с Pattern 6
      const candidateAuthor = `${p3[1]} ${p3[2].slice(0, -1)}`;
      const candidateTitle = p3[3].trim();
      if (candidateTitle.length > 2) {
        author = candidateAuthor;
        s = candidateTitle;
        if (p3[4]) year = parseInt(p3[4]);
      }
    }
  }

  // ── Pattern 3b: "Фамилия И В , Название" (snake_case без точек, уже нормализован) ──
  if (!author) {
    const p3b = s.match(/^([А-ЯA-Z][а-яa-z]{1,20}) ((?:[А-ЯA-Z] ){1,3}), (.+?)(?:\s+((?:19|20)\d{2}))?$/);
    if (p3b) {
      const initials = p3b[2].trim().split(' ').join('.');
      const candidateAuthor = `${p3b[1]} ${initials}`;
      const candidateTitle = p3b[3].trim();
      if (candidateTitle.length > 2) {
        author = candidateAuthor;
        s = candidateTitle;
        if (p3b[4]) year = parseInt(p3b[4]);
      }
    }
  }

  // ── Pattern 6: "Автор(ы) - Название [- Год]" ──
  // Один или несколько авторов через запятую (или пробел) перед дефисом-разделителем.
  // Поддерживает: дефисные фамилии (Бонч-Бруевич), сокращения (Дж., К.), «и др.»
  if (!author) {
    const p6 = AUTHORS_COMMA.exec(s) || AUTHORS_SPACE.exec(s);
    if (p6) {
      const candidateAuthor = p6[1].trim().replace(/,\s*$/, '');
      let candidateTitle = p6[2].trim();
      // Убираем год в конце: "- 2011" или "(2003)"
      const ym = candidateTitle.match(/\s+-\s+((?:19|20)\d{2})\s*$/) ||
                 candidateTitle.match(/\s+\(((?:19|20)\d{2})\)\s*$/);
      if (ym) {
        year = parseInt(ym[1]);
        candidateTitle = candidateTitle.slice(0, -ym[0].length).trim();
      }
      if (candidateAuthor.length <= 120 && candidateTitle.length > 2) {
        author = candidateAuthor;
        s = candidateTitle;
      }
    }
  }

  // ── Pattern 4: "Название [Год] Автор(ы)" ──
  if (!author) {
    const p4 = s.match(/^(.+?)\s+\[(\d{4}(?:\s*-?\s*\d{0,4})?(?:\s*[а-яa-z\s,.-]*)?)\]\s+(.+)$/);
    if (p4) {
      const candidateTitle = p4[1].trim();
      const bracketContent = p4[2].trim();
      // Убираем завершающую точку, если она НЕ является инициалом (не предшествует заглавной букве)
      const candidateAuthor = p4[3].trim().replace(/(?<![А-ЯA-Z])\.\s*$/, '');
      const yearInBracket = bracketContent.match(/((?:19|20)\d{2})/);
      const looksLikeAuthor = /^[А-ЯA-Z]/.test(candidateAuthor) && candidateAuthor.length >= 3;
      if (yearInBracket && looksLikeAuthor && candidateTitle.length > 1) {
        author = candidateAuthor;
        s = candidateTitle;
        year = parseInt(yearInBracket[1]);
      }
    }
  }

  // ── Pattern 4b: "Название [Год]" — без автора ──
  if (!author) {
    const p4b = s.match(/^(.+?)\s+\[((?:19|20)\d{2})\]\s*$/);
    if (p4b) {
      s = p4b[1].trim();
      year = parseInt(p4b[2]);
    }
  }

  // ── Pattern 5: "Фамилия И.[О.] Название [- Год]" (одиночный автор без дефиса) ──
  if (!author) {
    const p5 = s.match(/^([А-ЯA-Z][а-яa-z]+\s+(?:[А-ЯA-Z]\.){1,2})\s+(.+)$/);
    if (p5) {
      const candidateAuthor = p5[1].trim();
      let candidateTitle = p5[2].trim();
      candidateTitle = candidateTitle.replace(/^[-–—]\s+/, '');
      const ym = candidateTitle.match(/\s+-\s+((?:19|20)\d{2})\s*$/);
      if (ym) {
        year = parseInt(ym[1]);
        candidateTitle = candidateTitle.slice(0, -ym[0].length).trim();
      }
      if (candidateAuthor.length <= 30 && candidateTitle.length > 2) {
        author = candidateAuthor;
        s = candidateTitle;
      }
    }
  }

  // ── Pattern 7: "Название (Год)" — год в круглых скобках в конце ──
  if (!year) {
    const py = s.match(/^(.+?)\s+\(((?:19|20)\d{2})\)\s*$/);
    if (py) {
      s = py[1].trim();
      year = parseInt(py[2]);
    }
  }

  // ── Cleanup ──

  // Убираем ведущий дефис-разделитель
  s = s.replace(/^[-–—]\s+/, '');

  // Убираем ведущий #
  s = s.replace(/^#\s*/, '');

  // Убираем числовой префикс только если 1-2 цифры + разделитель (серийный номер)
  // НЕ убираем "100 примеров" — там 3+ цифры, это часть title
  s = s.replace(/^\d{1,2}[-.\s]+/, '');

  // Убираем оставшийся [год] внутри/конце title
  s = s.replace(/\s*\[((?:19|20)\d{2})(?:\s*-?\s*\d{0,4})?\]\s*/g, (_match, y) => {
    if (!year) year = parseInt(y);
    return ' ';
  });
  s = s.replace(/\s*\(((?:19|20)\d{2})\)\s*$/g, (_match, y) => {
    if (!year) year = parseInt(y);
    return '';
  });

  // Убираем год "- 2015" в конце
  const trailingYear = s.match(/\s+-\s+((?:19|20)\d{2})\s*$/);
  if (trailingYear) {
    if (!year) year = parseInt(trailingYear[1]);
    s = s.slice(0, -trailingYear[0].length).trim();
  }

  // Убираем ведущий и завершающий дефис-разделитель
  s = s.replace(/^[-–—]\s+/, '').replace(/\s+[-–—]\s*$/, '');

  // Нормализуем пробелы
  s = s.replace(/\s+/g, ' ').trim();

  // URL-slug → читаемый title (дефисы → пробелы)
  // Применяем ПОСЛЕ всех паттернов, чтобы не мешать парсингу "Бонч-Бруевич"
  if (isUrlSlug(s)) {
    s = slugToTitle(s);
  }

  if (!s) return { author, year };

  return { title: s || undefined, author, year };
}

// ─── Title quality scoring ──────────────────────────────────────────────────

/**
 * Оценка качества заголовка (0–100). Используется для выбора лучшего
 * варианта среди метаданных, имени файла и дубликатов.
 *
 * Высокий балл = чистое, информативное название без мусора.
 */
export function titleQuality(title: string | null | undefined): number {
  if (!title || !title.trim()) return 0;
  const s = title.trim();

  let score = 50; // базовый балл для непустой строки

  if (isJunkBookTitle(s)) score -= 45;

  // ── Длина ──
  if (s.length < 3) score -= 30;
  else if (s.length >= 5 && s.length <= 120) score += 10;
  if (s.length > 200) score -= 20;

  // ── Подчёркивания (filename-slug) ──
  if (s.includes('_')) score -= 15;

  // ── Содержит расширение файла ──
  if (/\.(pdf|djvu?|epub|fb2|doc|docx|mobi|rtf|txt|htm|html)\b/i.test(s)) score -= 20;

  // ── OCR-артефакты ──
  const doubleSpaces = (s.match(/\s{2,}/g) || []).length;
  if (doubleSpaces > 2) score -= 15;
  else if (doubleSpaces > 0) score -= 5;
  // Символы замены/спецсимволы
  if (/[№\uFFFD]/.test(s)) score -= 10;
  // Мусорные символы в заголовке: <, >, и т.п.
  if (/[<>{}]/.test(s)) score -= 10;
  // Разрядный текст (отдельные буквы через пробел): "А П Р Е Л Ь"
  if (/(([А-ЯA-Z0-9] ){3,})/.test(s)) score -= 20;

  // ── Автор внутри названия ──
  // Паттерн: "Фамилия И.О. Название" или "Имя Фамилия  Название"
  if (/^[А-ЯA-Z][а-яa-z]+\s+[А-ЯA-Z]\.\s*[А-ЯA-Z]?\.\s+/.test(s)) score -= 10;
  // Двойные пробелы между автором и названием (OCR-титульная страница)
  if (/^[А-ЯA-Z][а-яa-z]+\s{2,}[А-ЯA-Z]/.test(s)) score -= 10;

  // ── Формат-теги в названии ──
  if (/\[(?:PDF|DjVu|DJVU|RUS|ENG|RU|EN|fb2|epub|mobi)[,\s]*\]/i.test(s)) score -= 10;
  if (/\(z-lib\.org\)/i.test(s)) score -= 10;
  if (/\(\d+\.?\s*изд\.?\)/i.test(s)) score -= 5; // (8.изд) — не мусор, но шум
  if (TOOL_OR_SITE_TITLE_RE.test(s)) score -= 25;
  if (WATERMARK_TITLE_RE.test(s)) score -= 25;
  if (BOILERPLATE_TITLE_RE.test(s)) score -= 30;

  // ── Бонус за кириллицу ──
  if (/[а-яА-ЯёЁ]/.test(s)) score += 5;

  // ── Бонус за отсутствие мусора (чистое название) ──
  const alphanumRatio = (s.match(/[а-яёА-ЯЁa-zA-Z0-9]/g) || []).length / s.length;
  if (alphanumRatio > 0.85) score += 5;

  // ── Только UPPERCASE (OCR) ──
  const upperLetters = (s.match(/[А-ЯA-Z]/g) || []).length;
  const lowerLetters = (s.match(/[а-яa-z]/g) || []).length;
  if (upperLetters > 5 && lowerLetters > 0 && upperLetters / (upperLetters + lowerLetters) > 0.7) score -= 10;

  // ── URL-slug (дефисы без пробелов) ──
  if (isUrlSlug(s)) score -= 10;

  // ── Серийные номера в начале ──
  if (/^\d{1,3}[.\s-]+/.test(s)) score -= 5;

  return Math.max(0, Math.min(100, score));
}

// ─── Clean raw title (metadata or filename) ────────────────────────────────

export interface CleanedTitle {
  title: string;
  author?: string;
  year?: number;
}

/**
 * Очистка «сырого» заголовка из любого источника (метаданные PDF, имя файла,
 * OCR-текст). Возвращает нормализованный title + извлечённые author/year.
 *
 * Применять к ЛЮБОМУ кандидату перед сравнением качества.
 */
export function cleanRawTitle(raw: string): CleanedTitle {
  if (!raw || !raw.trim()) return { title: '' };

  let s = raw.trim();
  let author: string | undefined;
  let year: number | undefined;

  // 1. Подчёркивания → пробелы
  s = s.replace(/_/g, ' ');

  // 2. Убираем формат-теги: [PDF, RUS], [DjVu], [RU + EN]
  s = s.replace(/\s*\[(?:PDF|DjVu|DJVU|RUS|ENG|RU|EN|fb2|epub|mobi)(?:\s*[,+]\s*(?:PDF|DjVu|DJVU|RUS|ENG|RU|EN|fb2|epub|mobi))*\s*\]/gi, '');

  // 3. Убираем (z-lib.org), (libgen), ( etc.), (T)
  s = s.replace(/\s*\(z-lib\.org\)\s*/gi, '');
  s = s.replace(/\s*\(libgen\)\s*/gi, '');
  s = s.replace(/\s*\(\s*etc\.\s*\)\s*/gi, '');
  s = s.replace(/\s*\(T\)\s*$/g, '');
  s = s.replace(/\b(?:tlgm|it[_\s-]?boooks?|telegram|t\.me\/\S+|@\w{3,})\b.*$/i, '');
  s = s.replace(/^\s*\(?ред\.?\)?\s*[-–—]\s*/i, '');
  s = s.replace(/^database\s*-\s*[\d,\s]+$/i, '');

  // 4. Убираем "(N.изд)" — номер издания
  s = s.replace(/\s*\(\d+\.?\s*изд\.?\)\s*/gi, '');

  // 5. Убираем расширения файлов в конце
  s = s.replace(/\.(pdf|djvu?|epub|fb2|doc|docx|mobi|rtf|txt|htm|html)\s*$/i, '');

  // 6. Нормализуем пробелы
  s = s.replace(/[-–—]{2,}/g, ' ').replace(/\s+/g, ' ').trim();

  // 7. URL-slug → читаемый title
  if (isUrlSlug(s)) {
    s = slugToTitle(s);
  }

  // 8. Парсим автора/год через полноценный parseFilename
  const parsed = parseFilename(s);
  if (parsed.title) s = parsed.title;
  if (parsed.author) author = parsed.author;
  if (parsed.year) year = parsed.year;

  return { title: s.trim(), author, year };
}
