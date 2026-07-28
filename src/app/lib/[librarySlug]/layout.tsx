import AppShell from '@/components/AppShell';
import { bookService } from '@/services/bookService';
import { libraryService } from '@/services/libraryService';

export default async function LibSlugLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ librarySlug: string }>;
}) {
  const { librarySlug } = await params;
  const initialLibraries = libraryService.findAll();
  const library = initialLibraries.find((candidate) => candidate.slug === librarySlug);
  const filterMeta = library ? bookService.getFiltersMeta(library.id) : undefined;
  // `genres` duplicates every value already present in `genreGroups`. Keep a
  // single copy in the RSC payload; Sidebar derives the flat list on hydrate.
  const initialFilterMeta = filterMeta ? {
    genreGroups: filterMeta.genreGroups,
    authorCount: filterMeta.authorCount,
    seriesCount: filterMeta.seriesCount,
    tagCount: filterMeta.tagCount,
  } : undefined;
  return (
    <AppShell
      sidebarLibraryId={library?.id}
      initialFilterMeta={initialFilterMeta}
      initialLibraries={initialLibraries}
    >
      {children}
    </AppShell>
  );
}
