/** Field separator within an .inp line */
export const FIELD_SEPARATOR = '\x04';

/** Author separator within the authors field */
export const AUTHOR_SEPARATOR = ':';

/** Name part separator within a single author (last,first,middle) */
export const NAME_SEPARATOR = ',';

/**
 * Current standard field order. `structure.info` is authoritative when it is
 * present; this constant is used by exports and as a safe fallback for modern
 * files whose metadata entry is missing.
 */
export const STANDARD_INPX_FIELDS = [
  'AUTHOR',
  'GENRE',
  'TITLE',
  'SERIES',
  'SERNO',
  'FILE',
  'SIZE',
  'LIBID',
  'DEL',
  'EXT',
  'DATE',
  'INSNO',
  'LANG',
  'LIBRATE',
  'KEYWORDS',
  'YEAR',
  'SOURCELIB',
] as const;

/** Legacy layout produced/consumed by older versions of book-lib. */
export const LEGACY_INPX_FIELDS = [
  'AUTHOR',
  'GENRE',
  'TITLE',
  'SERIES',
  'SERNO',
  'FILE',
  'SIZE',
  'LIBID',
  'DEL',
  'EXT',
  'DATE',
  'LANG',
  'LIBRATE',
  'KEYWORDS',
  'YEAR',
  'SOURCELIB',
  'INSNO',
] as const;

export const INPX_STRUCTURE_INFO = `${STANDARD_INPX_FIELDS.join(';')};`;

export type InpxFieldName = typeof STANDARD_INPX_FIELDS[number];
