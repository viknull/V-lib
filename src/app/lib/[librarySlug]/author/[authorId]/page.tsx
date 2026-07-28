import Link from 'next/link';
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import {
  MdArrowBack,
  MdAutoStories,
  MdCalendarMonth,
  MdCollectionsBookmark,
  MdPerson,
  MdPhotoLibrary,
} from 'react-icons/md';
import { verifyToken } from '@/libs/auth';
import { authorService } from '@/services/authorService';
import { bookService } from '@/services/bookService';
import { normalizeBookListSort, type BookListSort } from '@/services/books/bookListSort';
import { libraryService } from '@/services/libraryService';
import BookCard from '@/components/BookCard';
import AuthorPhotoImage from '@/components/AuthorPhotoImage';
import ClientPageTitle from '@/components/ClientPageTitle';
import TopBar from '@/components/TopBar';

export const dynamic = 'force-dynamic';

const BOOKS_PER_PAGE = 35;

interface PageProps {
  params: Promise<{ librarySlug: string; authorId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const SORT_OPTIONS: Array<{ value: BookListSort; label: string }> = [
  { value: 'year', label: 'Сначала новые' },
  { value: 'year_asc', label: 'Сначала ранние' },
  { value: 'title', label: 'По названию' },
  { value: 'dateAdded', label: 'Недавно добавленные' },
];

function stringParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function pageHref(librarySlug: string, authorId: number, page: number, sort: BookListSort): string {
  const params = new URLSearchParams();
  if (page > 1) params.set('page', String(page));
  if (sort !== 'year') params.set('sort', sort);
  const query = params.toString();
  return `/lib/${librarySlug}/author/${authorId}${query ? `?${query}` : ''}`;
}

function bookCountLabel(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;
  const noun = lastTwo >= 11 && lastTwo <= 14
    ? 'книг'
    : last === 1
      ? 'книга'
      : last >= 2 && last <= 4
        ? 'книги'
        : 'книг';
  return `${count.toLocaleString('ru-RU')} ${noun}`;
}

function paginationPages(current: number, total: number): Array<number | 'ellipsis-left' | 'ellipsis-right'> {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);
  const pages: Array<number | 'ellipsis-left' | 'ellipsis-right'> = [1];
  if (current > 3) pages.push('ellipsis-left');
  for (let page = Math.max(2, current - 1); page <= Math.min(total - 1, current + 1); page++) pages.push(page);
  if (current < total - 2) pages.push('ellipsis-right');
  pages.push(total);
  return pages;
}

export default async function AuthorPage({ params, searchParams }: PageProps) {
  const [{ librarySlug, authorId: rawAuthorId }, query, cookieStore] = await Promise.all([
    params,
    searchParams,
    cookies(),
  ]);
  const token = cookieStore.get('auth-token')?.value;
  const auth = token ? await verifyToken(token) : null;
  if (!auth?.userId) redirect('/login');

  const authorId = Number(rawAuthorId);
  if (!Number.isInteger(authorId) || authorId <= 0) notFound();
  const library = libraryService.findBySlug(librarySlug);
  if (!library) notFound();

  const profile = authorService.getProfile(authorId, library.id);
  if (!profile) notFound();

  const requestedPage = Number.parseInt(stringParam(query.page) ?? '1', 10);
  const page = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const sort = normalizeBookListSort(stringParam(query.sort));
  const booksResult = bookService.findCatalog({
    authorIds: [authorId],
    libraryId: library.id,
    userId: auth.userId,
    page,
    limit: BOOKS_PER_PAGE,
    sortBy: sort,
    includeDescription: false,
  });
  const totalPages = Math.ceil(booksResult.total / BOOKS_PER_PAGE);
  if (totalPages > 0 && page > totalPages) {
    redirect(pageHref(librarySlug, authorId, totalPages, sort));
  }
  const primaryPhoto = profile.primaryPhotoIndex == null
    ? null
    : profile.photos.find((photo) => photo.index === profile.primaryPhotoIndex) ?? null;
  const initials = profile.name.split(/\s+/).slice(0, 2).map((part) => part.charAt(0)).join('').toUpperCase();

  return (
    <div className="min-h-full pb-8">
      <ClientPageTitle title={profile.name} />
      <TopBar>
        <Link href={`/lib/${librarySlug}`} className="btn btn-ghost btn-sm gap-1 text-base-content/60 hover:text-base-content">
          <MdArrowBack size={18} />
          {library.name}
        </Link>
      </TopBar>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-10">
        <aside className="space-y-4">
          <div className="relative mx-auto aspect-square w-full max-w-[260px] overflow-hidden rounded-2xl bg-gradient-to-br from-primary/20 to-secondary/20 shadow-md">
            <div className="flex h-full w-full items-center justify-center text-6xl font-bold text-primary/45">
              {initials || <MdPerson size={80} />}
            </div>
            {primaryPhoto && (
              <AuthorPhotoImage
                src={primaryPhoto.url}
                alt={profile.name}
                className="absolute inset-0 h-full w-full object-cover"
                loading="eager"
                fetchPriority="high"
              />
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-base-100 p-3 text-center shadow-sm">
              <MdAutoStories size={22} className="mx-auto mb-1 text-primary" />
              <div className="text-lg font-bold">{profile.bookCount}</div>
              <div className="text-xs text-base-content/50">Книг</div>
            </div>
            <div className="rounded-xl bg-base-100 p-3 text-center shadow-sm">
              <MdCollectionsBookmark size={22} className="mx-auto mb-1 text-secondary" />
              <div className="text-lg font-bold">{profile.seriesCount}</div>
              <div className="text-xs text-base-content/50">Серий</div>
            </div>
          </div>

          {(profile.firstYear != null || profile.lastYear != null) && (
            <div className="flex items-center gap-2 rounded-xl bg-base-100 p-3 text-sm shadow-sm">
              <MdCalendarMonth size={20} className="shrink-0 text-base-content/40" />
              <span>
                Годы книг: {profile.firstYear ?? '—'}{profile.lastYear !== profile.firstYear ? `–${profile.lastYear ?? '—'}` : ''}
              </span>
            </div>
          )}

          {profile.sourceNames.length > 0 && (
            <div className="text-xs text-base-content/40">
              Источник профиля: {profile.sourceNames.join(', ')}
            </div>
          )}
        </aside>

        <main className="min-w-0 space-y-7">
          <section>
            <h1 className="mb-3 text-3xl font-bold leading-tight md:text-4xl">{profile.name}</h1>
            {profile.biography ? (
              <div className="whitespace-pre-line text-sm leading-relaxed text-base-content/75 md:text-base">
                {profile.biography}
              </div>
            ) : (
              <p className="italic text-base-content/40">Биография пока не загружена</p>
            )}
          </section>

          {profile.photos.length > 1 && (
            <section>
              <h2 className="mb-3 flex items-center gap-2 text-xl font-semibold">
                <MdPhotoLibrary className="text-primary" /> Фотографии
              </h2>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 xl:grid-cols-6">
                {profile.photos.map((photo) => (
                  <a
                    key={photo.index}
                    href={photo.url}
                    target="_blank"
                    rel="noreferrer"
                    className="group relative aspect-square overflow-hidden rounded-lg bg-base-200"
                    title={photo.filename}
                  >
                    <AuthorPhotoImage
                      src={photo.url}
                      alt={`${profile.name}: ${photo.filename}`}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform group-hover:scale-105"
                      hideContainerOnError
                    />
                  </a>
                ))}
              </div>
            </section>
          )}

          {(profile.topGenres.length > 0 || profile.topSeries.length > 0) && (
            <section className="grid gap-4 sm:grid-cols-2">
              {profile.topGenres.length > 0 && (
                <div className="rounded-xl bg-base-100 p-4 shadow-sm">
                  <h2 className="mb-3 font-semibold">Основные жанры</h2>
                  <div className="flex flex-wrap gap-2">
                    {profile.topGenres.map((genre) => (
                      <Link
                        key={genre.name}
                        href={`/lib/${librarySlug}?genres=${encodeURIComponent(genre.name)}`}
                        className="badge badge-outline inline-flex h-auto min-h-6 max-w-full flex-wrap items-center gap-1 whitespace-normal px-2 py-1 text-left leading-tight transition-colors hover:border-primary hover:bg-primary hover:text-primary-content"
                      >
                        <span className="min-w-0 break-words">{genre.name}</span>
                        <span className="shrink-0 opacity-55">{genre.count}</span>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
              {profile.topSeries.length > 0 && (
                <div className="rounded-xl bg-base-100 p-4 shadow-sm">
                  <h2 className="mb-3 font-semibold">Серии</h2>
                  <div className="flex flex-wrap gap-2">
                    {profile.topSeries.map((series) => (
                      <Link
                        key={series.name}
                        href={`/lib/${librarySlug}?series=${encodeURIComponent(series.name)}`}
                        className="badge badge-outline inline-flex h-auto min-h-6 max-w-full flex-wrap items-center gap-1 whitespace-normal px-2 py-1 text-left leading-tight transition-colors hover:border-secondary hover:bg-secondary hover:text-secondary-content"
                      >
                        <span className="min-w-0 break-words">{series.name}</span>
                        <span className="shrink-0 opacity-55">{series.count}</span>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
        </main>
      </div>

      <section className="mt-10 border-t border-base-200 pt-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold">Книги автора</h2>
            <p className="text-sm text-base-content/50">{bookCountLabel(booksResult.total)} в этой библиотеке</p>
          </div>
          <div className="flex flex-wrap gap-1">
            {SORT_OPTIONS.map((option) => (
              <Link
                key={option.value}
                href={pageHref(librarySlug, authorId, 1, option.value)}
                className={`btn btn-sm ${sort === option.value ? 'btn-primary' : 'btn-ghost'}`}
              >
                {option.label}
              </Link>
            ))}
          </div>
        </div>

        {booksResult.books.length > 0 ? (
          <div className="grid grid-cols-3 gap-2 md:grid-cols-5 xl:grid-cols-7">
            {booksResult.books.map((book, index) => (
              <BookCard
                key={book.id}
                book={book}
                href={`/lib/${librarySlug}/book/${book.id}`}
                viewMode="grid"
                bookmarkStatus={book.readingListStatus ?? null}
                coverLoadingStrategy={index < 7 ? 'eager' : 'queued'}
              />
            ))}
          </div>
        ) : (
          <div className="rounded-xl bg-base-100 py-14 text-center text-base-content/45">
            Книг автора в этой библиотеке нет
          </div>
        )}

        {totalPages > 1 && (
          <nav className="mt-8 flex justify-center" aria-label="Страницы книг автора">
            <div className="join">
              <Link
                href={pageHref(librarySlug, authorId, Math.max(1, page - 1), sort)}
                aria-disabled={page <= 1}
                className={`join-item btn btn-sm ${page <= 1 ? 'btn-disabled' : ''}`}
              >
                ‹
              </Link>
              {paginationPages(page, totalPages).map((item) => typeof item === 'number' ? (
                <Link
                  key={item}
                  href={pageHref(librarySlug, authorId, item, sort)}
                  className={`join-item btn btn-sm ${item === page ? 'btn-active' : ''}`}
                  aria-current={item === page ? 'page' : undefined}
                >
                  {item}
                </Link>
              ) : (
                <span key={item} className="join-item btn btn-sm btn-disabled">…</span>
              ))}
              <Link
                href={pageHref(librarySlug, authorId, Math.min(totalPages, page + 1), sort)}
                aria-disabled={page >= totalPages}
                className={`join-item btn btn-sm ${page >= totalPages ? 'btn-disabled' : ''}`}
              >
                ›
              </Link>
            </div>
          </nav>
        )}
      </section>
    </div>
  );
}
