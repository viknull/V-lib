'use client';

import { useEffect, useState, use } from 'react';
import { useRouter } from 'next/navigation';
import { Library, FolderItem } from '@/types/library';
import FolderCard from '@/components/FolderCard';
import { MdArrowBack } from 'react-icons/md';
import { useLibrariesStore } from '@/store/librariesStore';
import TopBar from '@/components/TopBar';
import { fetchRootFolders } from './foldersApi';

export default function FoldersRootPage({
  params,
}: {
  params: Promise<{ librarySlug: string }>;
}) {
  const { librarySlug } = use(params);
  const router = useRouter();
  const { fetchLibraries } = useLibrariesStore();
  const [library, setLibrary] = useState<Library | null>(null);
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function loadFolders() {
      setLoading(true);
      try {
        const libs = await fetchLibraries();
        if (cancelled) return;

        const found = libs.find((l) => l.slug === librarySlug);
        if (!found) {
          router.replace('/library');
          return;
        }

        setLibrary(found);
        const rootFolders = await fetchRootFolders(found.id);
        if (cancelled) return;

        setFolders(rootFolders);
      } catch {
        if (!cancelled) {
          setFolders([]);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadFolders();

    return () => {
      cancelled = true;
    };
  }, [fetchLibraries, librarySlug, router]);

  if (loading) {
    return (
      <div>
        <div className="flex items-center gap-2 mb-6">
          <div className="h-5 w-20 bg-base-300 rounded" />
          <div className="h-5 w-4 bg-base-300 rounded" />
          <div className="h-5 w-32 bg-base-300 rounded" />
        </div>
        <div className="h-8 w-48 bg-base-300 rounded mb-6" />
        <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-32 bg-base-300 rounded-lg" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div>
      <TopBar>
        <div className="flex items-center gap-2 text-sm">
          <button onClick={() => router.push(`/lib/${librarySlug}`)} className="flex items-center gap-1 text-base-content/60 hover:text-base-content">
            <MdArrowBack size={16} />
            {library?.icon} {library?.name}
          </button>
          <span className="text-base-content/30">/</span>
          <span className="font-medium">Папки</span>
        </div>
      </TopBar>

      <h1 className="text-2xl font-bold mb-6">📁 Все категории</h1>

      {folders.length === 0 ? (
        <div className="text-center py-20 bg-base-100 rounded-lg">
          <div className="text-6xl mb-4">📂</div>
          <h2 className="text-xl font-bold mb-2">Нет категорий</h2>
          <p className="text-base-content/60">Создайте категории для организации книг</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
          {folders.map((folder) => (
            <FolderCard
              key={folder.id ?? '__uncategorized__'}
              folder={folder}
              onClick={() => {
                if (folder.id == null) {
                  router.push(`/lib/${librarySlug}/folders/__uncategorized__`);
                } else {
                  router.push(`/lib/${librarySlug}/folders/${folder.id}`);
                }
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
