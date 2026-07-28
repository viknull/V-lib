import { basename } from 'node:path';
import { getDb } from '@/libs/database';
import { decodeHtmlEntities } from '@/services/metadata/metadataNormalizer';
import type { AuthorFacetCount, AuthorPhoto, AuthorProfile } from '@/types/author';

interface AuthorRow {
  id: number;
  name: string;
}

interface ProfileRow {
  biography_html: string;
}

interface PhotoRow {
  entry_name: string;
}

interface StatsRow {
  book_count: number;
  first_year: number | null;
  last_year: number | null;
  series_count: number;
}

interface FacetRow {
  name: string;
  count: number;
}

interface SourceRow {
  name: string;
}

function decodedFilename(entryName: string): string {
  const name = basename(entryName.replace(/\\/g, '/'));
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

function cleanBiographyHtml(value: string | null | undefined): string | null {
  if (!value) return null;
  const text = decodeHtmlEntities(
    value
      .replace(/<!--[^]*?-->/g, '')
      .replace(/<(script|style|iframe|object|embed|svg|math|form)\b[^>]*>[^]*?<\/\1\s*>/gi, '')
      .replace(/\$\$[^$]+\$\$/g, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<li\b[^>]*>/gi, '\n• ')
      .replace(/<\/(?:p|div|li|h[1-6]|blockquote)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text || null;
}

function biographyImageNames(value: string | null | undefined): string[] {
  if (!value) return [];
  return [...value.matchAll(/\$\$([^$]+)\$\$/g)].map((match) => match[1].trim().toLowerCase());
}

function photoRows(db: ReturnType<typeof getDb>, authorId: number): PhotoRow[] {
  return db.prepare(`
    SELECT entry_name
    FROM inpx_author_assets
    WHERE author_id = ?
    ORDER BY source_id, archive_path, entry_name
    LIMIT 40
  `).all(authorId) as PhotoRow[];
}

export const authorService = {
  getProfile(authorId: number, libraryId: number): AuthorProfile | null {
    const db = getDb();
    const author = db.prepare(`SELECT id, name FROM enum_authors WHERE id = ?`).get(authorId) as AuthorRow | undefined;
    if (!author) return null;

    const profile = db.prepare(`
      SELECT biography_html
      FROM inpx_author_profiles
      WHERE author_id = ?
      ORDER BY length(biography_html) DESC, source_id
      LIMIT 1
    `).get(authorId) as ProfileRow | undefined;

    const rows = photoRows(db, authorId);
    const photos: AuthorPhoto[] = rows.map((row, index) => ({
      index,
      filename: decodedFilename(row.entry_name),
      url: `/api/authors/${authorId}/photos/${index}`,
    }));
    const imageNames = biographyImageNames(profile?.biography_html);
    const primaryPhoto = imageNames
      .map((imageName) => photos.find((photo) => photo.filename.toLowerCase() === imageName))
      .find((photo) => photo != null);

    const stats = db.prepare(`
      SELECT
        COUNT(DISTINCT book.id) AS book_count,
        MIN(book.year) AS first_year,
        MAX(book.year) AS last_year,
        COUNT(DISTINCT series.series_id) AS series_count
      FROM book_authors author_link
      JOIN books book ON book.id = author_link.book_id
      LEFT JOIN book_series series ON series.book_id = book.id
      WHERE author_link.author_id = ?
        AND book.library_id = ?
        AND book.deleted_at IS NULL
    `).get(authorId, libraryId) as StatsRow;

    const topGenres = db.prepare(`
      SELECT genre.name, COUNT(DISTINCT book.id) AS count
      FROM book_authors author_link
      JOIN books book ON book.id = author_link.book_id
      JOIN book_genres genre_link ON genre_link.book_id = book.id
      JOIN enum_genres genre ON genre.id = genre_link.genre_id
      WHERE author_link.author_id = ? AND book.library_id = ? AND book.deleted_at IS NULL
      GROUP BY genre.id, genre.name
      ORDER BY count DESC, genre.name
      LIMIT 8
    `).all(authorId, libraryId) as FacetRow[];

    const topSeries = db.prepare(`
      SELECT series.name, COUNT(DISTINCT book.id) AS count
      FROM book_authors author_link
      JOIN books book ON book.id = author_link.book_id
      JOIN book_series series_link ON series_link.book_id = book.id
      JOIN enum_series series ON series.id = series_link.series_id
      WHERE author_link.author_id = ? AND book.library_id = ? AND book.deleted_at IS NULL
      GROUP BY series.id, series.name
      ORDER BY count DESC, series.name
      LIMIT 8
    `).all(authorId, libraryId) as FacetRow[];

    const sourceNames = (db.prepare(`
      SELECT DISTINCT source.name
      FROM sources source
      WHERE source.id IN (
        SELECT source_id FROM inpx_author_profiles WHERE author_id = ?
        UNION
        SELECT source_id FROM inpx_author_assets WHERE author_id = ?
      )
      ORDER BY source.name
    `).all(authorId, authorId) as SourceRow[]).map((row) => row.name);

    return {
      id: author.id,
      name: author.name,
      biography: cleanBiographyHtml(profile?.biography_html),
      photos,
      primaryPhotoIndex: primaryPhoto?.index ?? photos[0]?.index ?? null,
      bookCount: stats.book_count,
      firstYear: stats.first_year,
      lastYear: stats.last_year,
      seriesCount: stats.series_count,
      topGenres: topGenres as AuthorFacetCount[],
      topSeries: topSeries as AuthorFacetCount[],
      sourceNames,
    };
  },
};
