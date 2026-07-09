'use client';

import { useCallback, useMemo, useState } from 'react';
import Sidebar from '@/components/Sidebar';
import TopBar from '@/components/TopBar';
import { LayoutProvider } from '@/context/LayoutContext';
import { clearCachedCurrentUser } from '@/hooks/useCurrentUser';
import { logoutUser } from '@/libs/authApi';

export default function ReadingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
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
        />
        <div className="lg:ml-72">
          <TopBar>
            <span className="text-lg font-bold">Читаю сейчас</span>
          </TopBar>
          <main className="p-4">{children}</main>
        </div>
      </div>
    </LayoutProvider>
  );
}
