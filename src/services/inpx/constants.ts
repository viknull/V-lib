/** Field separator within an .inp line */
export const FIELD_SEPARATOR = '\x04';

/** Author separator within the authors field */
export const AUTHOR_SEPARATOR = ':';

/** Name part separator within a single author (last,first,middle) */
export const NAME_SEPARATOR = ',';

/**
 * Field order in standard INPX .inp files.
 * AUTHOR;GENRE;TITLE;SERIES;SERNO;FILE;SIZE;LIBID;DEL;EXT;DATE;LANG;LIBRATE;KEYWORDS;...
 */
export const FIELD_NAMES = [
  'authors',    // 0
  'genres',     // 1
  'title',      // 2
  'series',     // 3
  'seriesNumber', // 4
  'fileName',   // 5
  'size',       // 6
  'libId',      // 7
  'isDeleted',  // 8
  'extension',  // 9
  'date',       // 10
  'language',   // 11
  'rate',       // 12
  'keywords',   // 13
  'year',       // 14  (may be absent in older formats)
  'sourceLib',  // 15
  'insideNo',   // 16
] as const;
