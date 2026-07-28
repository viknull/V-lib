import type { Book, ReadingListStatus } from '@/types';

/** Correlated subqueries that resolve junction-table data via GROUP_CONCAT.
 *  Append to any `SELECT b.* ...` query (requires alias `b` for books table). */
export const RELATION_SUBQUERIES = `
  ,(SELECT GROUP_CONCAT(ea.name, '|||') FROM book_authors ba JOIN enum_authors ea ON ba.author_id = ea.id WHERE ba.book_id = b.id ORDER BY ba.position) AS _authors
  ,(SELECT json_group_array(json_object('id',ea.id,'name',ea.name,'position',ba.position)) FROM book_authors ba JOIN enum_authors ea ON ba.author_id = ea.id WHERE ba.book_id = b.id ORDER BY ba.position) AS _authors_json
  ,(SELECT GROUP_CONCAT(eg.name, '|||') FROM book_genres bg JOIN enum_genres eg ON bg.genre_id = eg.id WHERE bg.book_id = b.id) AS _genres
  ,(SELECT GROUP_CONCAT(et.name, '|||') FROM book_tags bt JOIN enum_tags et ON bt.tag_id = et.id WHERE bt.book_id = b.id) AS _tags
  ,(SELECT json_group_array(json_object('name',es.name,'index',bseries.series_index,'position',bseries.position)) FROM book_series bseries JOIN enum_series es ON es.id = bseries.series_id WHERE bseries.book_id = b.id ORDER BY bseries.position) AS _series_json
  ,(SELECT el.code FROM enum_languages el WHERE el.id = b.language_id) AS _language_code
  ,(SELECT ep.name FROM enum_publishers ep WHERE ep.id = b.publisher_id) AS _publisher_name
  ,(SELECT json_object('formats',(SELECT GROUP_CONCAT(fmt,'|||') FROM (SELECT DISTINCT format AS fmt FROM book_files WHERE book_id=b.id)),'pp',MAX(CASE WHEN bf.is_primary=1 THEN bf.file_path END),'pf',MAX(CASE WHEN bf.is_primary=1 THEN bf.format END),'sz',COALESCE(SUM(bf.file_size),0)) FROM book_files bf WHERE bf.book_id=b.id) AS _files_json
`;

export const LIST_BOOK_COLUMNS = `
  b.id, b.title, b.author, b.year, b.description, b.isbn, b.subjects, b.pages, b.rating, b.rating_count,
  b.age_restriction,
  b.cover_path, b.data_quality, b.primary_source_id, b.date_added, b.created_at,
  b.title_sort, b.author_sort,
  b.updated_at, b.deleted_at, b.library_id
`;

/** Raw source budget before list DTOs clean markup and create a 560-char preview. */
const CATALOG_LIST_DESCRIPTION_SOURCE_CHARS = 721;

/** Columns required by catalog cards and cursor generation. */
const CATALOG_BOOK_COLUMNS_COMMON = `
  b.id, b.title, b.author, b.year,
  b.pages, b.rating, b.date_added, b.created_at, b.updated_at, b.deleted_at, b.library_id,
  b.title_sort, b.author_sort
`;

export const CATALOG_BOOK_COLUMNS = `
  b.id, b.title, b.author, b.year, substr(b.description, 1, ${CATALOG_LIST_DESCRIPTION_SOURCE_CHARS}) AS description,
  b.pages, b.rating, b.date_added, b.created_at, b.updated_at, b.deleted_at, b.library_id,
  b.title_sort, b.author_sort
`;

/** Grid cards do not render annotations, so avoid reading and serializing them. */
export const CATALOG_BOOK_COLUMNS_WITHOUT_DESCRIPTION = CATALOG_BOOK_COLUMNS_COMMON;

function splitJoined(v: string | null | undefined): string[] | undefined {
  return v ? v.split('|||') : undefined;
}

export function mapBookRow(row: any): Book {
  if (!row) return undefined as any;
  let seriesList: { name: string; index?: number; position: number }[] | undefined;
  let authorLinks: { id: number; name: string; position: number }[] | undefined;
  if (row._authors_json) {
    try { authorLinks = JSON.parse(row._authors_json); } catch { authorLinks = undefined; }
  }
  if (row._series_json) {
    try { seriesList = JSON.parse(row._series_json); } catch { seriesList = undefined; }
  }
  const primarySeries = seriesList?.[0];

  return {
    id: row.id,
    title: row.title,
    author: row.author,
    authors: splitJoined(row._authors),
    authorLinks,
    year: row.year ?? undefined,
    description: row.description,
    isbn: row.isbn ?? undefined,
    language: row._language_code ?? undefined,
    publisher: row._publisher_name ?? row.publisher ?? undefined,
    // Primary series (first by position) for backward compat; full list in seriesList
    series: primarySeries?.name ?? undefined,
    seriesIndex: primarySeries?.index ?? undefined,
    seriesList,
    pages: row.pages ?? undefined,
    rating: row.rating ?? undefined,
    ratingCount: row.rating_count ?? undefined,
    ageRestriction: row.age_restriction ?? undefined,
    coverPath: row.cover_path,
    dataQuality: row.data_quality ?? undefined,
    primarySourceId: row.primary_source_id ?? undefined,
    genres: splitJoined(row._genres),
    tags: splitJoined(row._tags),
    subjects: row.subjects ? (() => { try { return JSON.parse(row.subjects); } catch { return []; } })() : undefined,
    // File info (from _files_json combined subquery)
    ...(() => {
      if (!row._files_json) return {};
      try {
        const f = JSON.parse(row._files_json);
        return {
          formats: f.formats ? f.formats.split('|||') : undefined,
          primaryFilePath: f.pp ?? undefined,
          primaryFormat: f.pf ? f.pf.toUpperCase() : undefined,
          totalFileSize: f.sz ?? undefined,
        };
      } catch { return {}; }
    })(),
    // Organization
    libraryId: row.library_id ?? undefined,
    dateAdded: row.date_added,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    readingListStatus: (row._reading_list_status as ReadingListStatus | null | undefined) ?? null,
  };
}
