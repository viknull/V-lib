export type BookFormat = 'EPUB' | 'PDF' | 'MOBI' | 'AZW' | 'AZW3' | 'CBZ' | 'FB2' | 'FBZ' | 'TXT' | 'MD' | 'DJVU' | 'DOC' | 'DOCX' | 'RTF' | 'HTM' | 'HTML';

export type BookNoteType = 'bookmark' | 'annotation' | 'excerpt';
export type HighlightStyle = 'highlight' | 'underline' | 'squiggly';
export type HighlightColor = 'red' | 'yellow' | 'green' | 'blue' | 'violet';

export const FIXED_LAYOUT_FORMATS: Set<BookFormat> = new Set(['PDF', 'CBZ', 'DJVU']);

export interface BookMetadata {
  title: string;
  author?: string;
  isbn?: string;
  language?: string;
  subjects?: string[];
  coverImageBlobUrl?: string;
  coverFileName?: string;
}

/**
 * Книга — единственная запись, даже если доступна из нескольких источников.
 * Файлы книги хранятся в book_files, связи с источниками — в book_source_*.
 */
export interface Book {
  id?: number;
  title: string;
  author?: string;             // Основной автор (для отображения, денормализованный)
  authors?: string[];          // Все авторы из junction table
  authorLinks?: { id: number; name: string; position: number }[];
  year?: number;
  description?: string;
  isbn?: string;
  language?: string;           // Код языка (из enum_languages)
  publisher?: string;          // Название издательства
  series?: string;             // Основная серия — первая по position (backward compat)
  seriesIndex?: number;        // Номер в основной серии
  seriesList?: { name: string; index?: number; position: number }[];  // Все серии
  pages?: number;
  rating?: number;             // Средний рейтинг 0-5
  ratingCount?: number;
  ageRestriction?: number;     // 0, 16, 18
  coverPath?: string | null;   // Локальный путь к обложке
  dataQuality?: number;        // 0-100, полнота данных
  primarySourceId?: number;    // FK → sources (лучший источник данных)

  // Классификация
  genres?: string[];           // Жанры из junction table
  tags?: string[];             // Теги из junction table (book_tags → enum_tags)
  subjects?: string[];         // Subjects (JSON array)

  // Файлы (из book_files, агрегированные)
  formats?: string[];          // Доступные форматы ['FB2', 'EPUB', 'PDF']
  primaryFilePath?: string;    // Путь к основному файлу
  primaryFormat?: BookFormat;  // Формат основного файла
  totalFileSize?: number;      // Суммарный размер всех файлов

  // Организационные
  libraryId?: number;          // Каноническая библиотека книги (books.library_id)

  // Timestamps (unix)
  dateAdded?: number;
  createdAt?: number;
  updatedAt?: number;
  deletedAt?: number | null;
  readingListStatus?: ReadingListStatus | null;
}

export interface BookSection {
  id: number;
  bookId: number;
  index: number; // порядок следования
  title: string; // название главы/секции
  href: string; // путь к секции в книге
  cfi?: string; // CFI для навигации
  size?: number; // размер секции в байтах
  isLinear: boolean; // часть ли основного контента
  level?: number;      // TOC depth: 0 = root chapter, 1 = sub-chapter, etc.
}

export interface BookReview {
  id: number;
  reviewer: string | null;
  reviewText: string;
  reviewedAt: string | null;
  sourceName: string | null;
  rating: number | null;
}

export interface BookReviewPage {
  reviews: BookReview[];
  total: number;
  offset: number;
  limit: number;
  hasMore: boolean;
}

export interface BookRatingBreakdownItem {
  rating: number;
  count: number;
}

export interface BookRatingDetails {
  rating: number | null;
  ratingCount: number | null;
  ratingSum: number | null;
  catalogRating: number | null;
  origin: string | null;
  isManual: boolean;
  sourceName: string | null;
  sourceType: string | null;
  reviewBreakdown: BookRatingBreakdownItem[];
  ratedReviewCount: number;
}

export interface User {
  id: number;
  username: string;
  passwordHash: string;
  createdAt: string;
}

export interface ReadingProgress {
  id?: number;
  userId: number;
  bookId: number;
  locationCfi?: string;
  sectionId?: number;
  sectionIndex?: number;
  sectionHref?: string;
  fraction?: number;
  startedAt?: string;
  lastReadAt?: string;
  finishedAt?: string;
  isCompleted?: boolean;
}

export interface Bookmark {
  id?: number;
  userId: number;
  bookId: number;
  label?: string;
  locationCfi: string;
  sectionId?: number;
  createdAt?: string;
}

export interface Annotation {
  id?: number;
  userId: number;
  bookId: number;
  type: BookNoteType;
  locationCfi: string;
  sectionId?: number;
  text?: string;
  note?: string;
  style?: HighlightStyle;
  color?: HighlightColor;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: number | null;
}

export interface UserSettings {
  id?: number;
  userId: number;
  theme: AppTheme;
  fontFamily?: string;
  fontSize: number;
  lineHeight: number;
  marginSize: number;
  scrollMode: boolean;
  textAlign: 'left' | 'center' | 'right' | 'justify';
  hyphenation: boolean;
  readerScrollMode?: boolean; // Режим прокрутки читалки
}

// Настройки читалки (по аналогии с readest)
export type AppTheme = 'light' | 'dark' | 'sepia' | 'night' | 'nord';
export type FontFamilyType = 'serif' | 'sans-serif' | 'monospace';
export type WritingMode = 'auto' | 'horizontal-tb' | 'vertical-rl' | 'horizontal-rl';
export type BackgroundSize = 'cover' | 'contain' | 'auto';
export type TTSHighlightStyle = 'highlight' | 'underline' | 'none';

export interface ReaderViewSettings {
  // Шрифты
  defaultFont: string;
  defaultFontSize: number;
  minimumFontSize: number;
  fontWeight: number;
  overrideFont: boolean;
  serifFont: string;
  sansSerifFont: string;
  monospaceFont: string;
  defaultCJKFont: string;

  // Отступы и интервалы
  paragraphMargin: number;
  lineHeight: number;
  wordSpacing: number;
  letterSpacing: number;
  textIndent: number;
  fullJustification: boolean;
  hyphenation: boolean;
  marginTopPx: number;
  marginBottomPx: number;
  marginLeftPx: number;
  marginRightPx: number;
  compactMarginTopPx: number;
  compactMarginBottomPx: number;
  compactMarginLeftPx: number;
  compactMarginRightPx: number;
  gapPercent: number;

  // Макет
  maxColumnCount: number;
  maxInlineSize: number;
  maxBlockSize: number;
  writingMode: WritingMode;
  overrideLayout: boolean;
  vertical: boolean;

  // Цвета и темы
  theme: AppTheme;
  customBgColor: string;
  customTextColor: string;
  overrideColor: boolean;
  invertImgColorInDark: boolean;
  backgroundTextureId: string;
  backgroundOpacity: number;
  backgroundSize: BackgroundSize;

  // Поведение
  scrolled: boolean;
  continuousScroll: boolean;
  scrollingOverlap: number;
  animated: boolean;
  disableClick: boolean;
  disableDoubleClick: boolean;
  fullscreenClickArea: boolean;
  swapClickArea: boolean;
  volumeKeysToFlip: boolean;
  allowScript: boolean;
  isEink: boolean;

  // Прогресс и UI
  showHeader: boolean;
  showFooter: boolean;
  showBarsOnScroll: boolean;
  showMarginsOnScroll: boolean;
  showRemainingTime: boolean;
  showRemainingPages: boolean;
  showProgressInfo: boolean;
  tapToToggleFooter: boolean;
  progressStyle: string;

  // PDF-специфичные настройки
  pdfZoom: 'page-fit' | 'page-width' | 'auto' | number;
  pdfRotation: 0 | 90 | 180 | 270;
  pdfBrightness: number;
  pdfContrast: number;
  pdfScrollMode: 'page' | 'vertical' | 'horizontal' | 'wrapped';
  pdfSpreadMode: 'none' | 'odd' | 'even';

  // DjVu-специфичные настройки
  djvuScrollMode: 'page' | 'scroll';
  djvuSpreadMode: boolean;
  djvuZoom: string;

  // Подсветка
  codeHighlighting: boolean;
  codeLanguage: string;
  ttsHighlightOptions: {
    style: TTSHighlightStyle;
    color: string;
  };
  enableAnnotationQuickActions: boolean;
  annotationQuickAction: string;
  copyToNotebook: boolean;
}

export interface ReaderSettings {
  id?: number;
  userId: number;
  // Глобальные настройки
  theme: AppTheme;
  autoScreenBrightness: boolean;
  screenBrightness: number;
  keepScreenOn: boolean;

  // Настройки для конкретной книги
  bookSettings: Record<string, ReaderViewSettings>;
  // Глобальные настройки просмотра
  globalViewSettings: ReaderViewSettings;
}

// ─── Дополнительные материалы к книге ────────────────────────────────────────

// ─── Список чтения / закладки ────────────────────────────────────────────────

export type ReadingListStatus = 'reading' | 'want_to_read' | 'read' | 'not_interested';

export interface ReadingListEntry {
  id: number;
  userId: number;
  bookId: number;
  status: ReadingListStatus;
  createdAt: number;
  updatedAt: number;
}

export const READING_LIST_STATUS_LABELS: Record<ReadingListStatus, string> = {
  reading: 'Читаю',
  want_to_read: 'Буду читать',
  read: 'Прочитано',
  not_interested: 'Не интересно',
};

// ─── Дополнительные материалы к книге ────────────────────────────────────────

export type MaterialType = 'file' | 'image' | 'audio' | 'video' | 'link';

export interface BookMaterial {
  id: number;
  bookId: number;
  userId?: number | null;
  type: MaterialType;
  title: string;
  description?: string;

  filePath?: string;
  fileSize?: number;
  mimeType?: string;
  originalFilename?: string;

  url?: string;

  sectionIndex?: number | null;
  pageNumber?: number | null;
  progressPercent?: number | null;
  locationCfi?: string | null;

  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
}
