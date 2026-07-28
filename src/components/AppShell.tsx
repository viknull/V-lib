'use client';

import { useCallback, useMemo, useState } from 'react';
import Sidebar from '@/components/Sidebar';
import { LayoutProvider } from '@/context/LayoutContext';
import { clearCachedCurrentUser } from '@/hooks/useCurrentUser';
import { logoutUser } from '@/libs/authApi';
import type { SidebarFilterSnapshot } from '@/types/libraryUi';
import type { Library } from '@/types/library';

interface AppShellProps {
  children: React.ReactNode;
  mainClassName?: string;
  sidebarLibraryId?: number;
  initialFilterMeta?: SidebarFilterSnapshot;
  initialLibraries?: Library[];
}

export default function AppShell({
  children,
  mainClassName = 'px-4 pb-4',
  sidebarLibraryId,
  initialFilterMeta,
  initialLibraries,
}: AppShellProps) {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  const handleLogout = useCallback(async () => {
    clearCachedCurrentUser();
    await logoutUser().catch(() => {});
    window.location.href = '/login';
  }, []);

  const ctx = useMemo(() => ({
    openSidebar: () => setIsSidebarOpen(true),
    logout: handleLogout,
  }), [handleLogout]);

  return (
    <LayoutProvider value={ctx}>
      <div className="min-h-screen bg-base-200">
        <Sidebar
          isOpen={isSidebarOpen}
          onClose={() => setIsSidebarOpen(false)}
          libraryId={sidebarLibraryId}
          initialFilterMeta={initialFilterMeta}
          initialLibraries={initialLibraries}
        />
        <div className="overflow-x-hidden lg:ml-72">
          <main className={mainClassName}>{children}</main>
        </div>
      </div>
    </LayoutProvider>
  );
}
