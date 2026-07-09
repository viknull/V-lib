'use client';

import { useCallback, useMemo, useState } from 'react';
import Sidebar from '@/components/Sidebar';
import { LayoutProvider } from '@/context/LayoutContext';
import { clearCachedCurrentUser } from '@/hooks/useCurrentUser';
import { logoutUser } from '@/libs/authApi';

interface AppShellProps {
  children: React.ReactNode;
  mainClassName?: string;
}

export default function AppShell({
  children,
  mainClassName = 'px-4 pb-4',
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
        />
        <div className="overflow-x-hidden lg:ml-72">
          <main className={mainClassName}>{children}</main>
        </div>
      </div>
    </LayoutProvider>
  );
}
