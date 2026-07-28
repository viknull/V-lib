import { naturalSortKey } from '@/libs/database';
import type { Book } from '@/types';
import { upsertBookFtsIdentity } from './bookFtsIdentity';
import {
  getOrCreateLanguageId,
  getOrCreatePublisherId,
  replaceBookRelations,
} from './bookRelationWriter';
import { getBookSeriesForUpdate, replaceBookSeries } from './bookSeriesWriter';
import { recalculateStoredBookDataQuality } from '../metadata/metadataQuality';
import { canonicalIsbnKey } from '../metadata/metadataNormalizer';

const SCALAR_UPDATE_COLUMNS: Readonly<Record<string, string>> = {
  title: 'title',
  author: 'author',
  description: 'description',
  subjects: 'subjects',
  dateAdded: 'date_added',
  coverPath: 'cover_path',
  pages: 'pages',
  isbn: 'isbn',
  year: 'year',
  rating: 'rating',
  ratingCount: 'rating_count',
  ageRestriction: 'age_restriction',
  primarySourceId: 'primary_source_id',
};

export function hasBookMutationUpdates(updates: Partial<Book>): boolean {
  return Object.keys(SCALAR_UPDATE_COLUMNS).some(field => field in updates)
    || 'language' in updates
    || 'publisher' in updates
    || 'series' in updates
    || 'seriesList' in updates
    || 'seriesIndex' in updates
    || 'authors' in updates
    || 'genres' in updates
    || 'tags' in updates;
}

/** Apply a validated book mutation inside the caller's transaction. */
export function applyBookMutation(
  db: any,
  id: number,
  existing: Book,
  updates: Partial<Book>,
): boolean {
  if (!hasBookMutationUpdates(updates)) return false;

  const seriesChanged = 'series' in updates || 'seriesList' in updates || 'seriesIndex' in updates;
  const relationUpdates = {
    authors: 'authors' in updates ? updates.authors ?? [] : undefined,
    genres: 'genres' in updates ? updates.genres ?? [] : undefined,
    tags: 'tags' in updates ? updates.tags ?? [] : undefined,
  };
  const fields: string[] = [];
  const values: unknown[] = [];
  for (const [field, column] of Object.entries(SCALAR_UPDATE_COLUMNS)) {
    if (!(field in updates)) continue;
    const rawValue = updates[field as keyof Book];
    const value = field === 'subjects' && Array.isArray(rawValue)
      ? JSON.stringify(rawValue)
      : rawValue ?? null;
    fields.push(`${column} = ?`);
    values.push(value);
  }

  if ('title' in updates) {
    fields.push('title_sort = ?');
    values.push(naturalSortKey(updates.title));
  }
  if ('author' in updates) {
    fields.push('author_sort = ?');
    values.push(naturalSortKey(updates.author));
  }
  if ('isbn' in updates) {
    fields.push('isbn_key = ?');
    values.push(canonicalIsbnKey(updates.isbn));
  }
  if ('language' in updates) {
    fields.push('language_id = ?');
    values.push(updates.language ? getOrCreateLanguageId(db, updates.language) : null);
  }
  if ('publisher' in updates) {
    fields.push('publisher_id = ?');
    values.push(updates.publisher ? getOrCreatePublisherId(db, updates.publisher) : null);
  }
  if ('rating' in updates || 'ratingCount' in updates) {
    fields.push(
      'rating_source_id = NULL',
      'rating_is_manual = 1',
      "rating_origin = 'manual'",
      'rating_source_key = NULL',
    );
  }

  if (seriesChanged) replaceBookSeries(db, id, getBookSeriesForUpdate(existing, updates));

  fields.push('updated_at = unixepoch()');
  values.push(id);
  db.prepare(`UPDATE books SET ${fields.join(', ')} WHERE id = ?`).run(...values);

  replaceBookRelations(db, id, relationUpdates);
  if ('title' in updates || 'author' in updates || 'authors' in updates || seriesChanged) {
    upsertBookFtsIdentity(db, id);
  }
  recalculateStoredBookDataQuality(db, id);
  return true;
}
