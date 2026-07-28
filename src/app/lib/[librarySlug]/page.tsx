import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { verifyToken } from '@/libs/auth';
import { bookService } from '@/services/bookService';
import { libraryService } from '@/services/libraryService';
import { isBookListSort } from '@/services/books/bookListSort';
import LibraryPageClient from './LibraryPageClient';

export const dynamic = 'force-dynamic';

const LIMIT = 42;
const VIEW_MODE_COOKIE = 'book-lib-library-view-mode';

interface PageProps {
  params: Promise<{ librarySlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function arrayParam(value: string | string[] | undefined): string[] {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function stringParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function toInitialViewMode(value?: string): 'grid' | 'list' {
  return value === 'list' ? 'list' : 'grid';
}

export default async function LibrarySlugPage({ params, searchParams }: PageProps) {
  const [{ librarySlug }, query] = await Promise.all([params, searchParams]);
  const cookieStore = await cookies();
  const token = cookieStore.get('auth-token')?.value;
  const auth = token ? await verifyToken(token) : null;
  if (!auth?.userId) redirect('/login');
  const initialViewMode = toInitialViewMode(cookieStore.get(VIEW_MODE_COOKIE)?.value);

  const library = libraryService.findBySlug(librarySlug);
  if (!library) redirect('/library');
  const page = Math.max(1, parseInt(stringParam(query.page) ?? '1', 10));
  const sortParam = stringParam(query.sort);
  const sortBy = sortParam && isBookListSort(sortParam) ? sortParam : 'year';
  const searchQuery = stringParam(query.q) ?? '';
  const selectedGenres = arrayParam(query.genres);
  const selectedAuthors = arrayParam(query.authors);
  const selectedSeries = arrayParam(query.series);
  const selectedTags = arrayParam(query.tags);

  const booksResult = bookService.findCatalog({
    q: searchQuery,
    page,
    limit: LIMIT,
    sortBy,
    libraryId: library.id,
    genres: selectedGenres,
    authors: selectedAuthors,
    series: selectedSeries,
    tags: selectedTags,
    userId: auth.userId,
    includeDescription: initialViewMode === 'list',
  });

  return (
    <LibraryPageClient
      key={library.slug}
      librarySlug={library.slug}
      library={library}
      initialBooks={booksResult.books}
      initialTotal={booksResult.total}
      initialNextCursor={booksResult.nextCursor}
      initialPreviousCursor={booksResult.previousCursor}
      initialPage={page}
      initialSortBy={sortBy}
      initialViewMode={initialViewMode}
      initialSearchQuery={searchQuery}
      initialFilters={{
        genres: selectedGenres,
        authors: selectedAuthors,
        series: selectedSeries,
        tags: selectedTags,
      }}
    />
  );
}
