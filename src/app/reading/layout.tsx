'use client';

import { useMemo, useState } from 'react';
import Sidebar from '@/components/Sidebar';
import TopBar from '@/components/TopBar';
import { LayoutProvider } from '@/context/LayoutContext';

export default function ReadingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    window.location.href = '/login';
  };

  const ctx = useMemo(() => ({ openSidebar: () => setIsSidebarOpen(true) }), []);

  return (
    <LayoutProvider value={ctx}>
      <div className="min-h-screen bg-base-200">
        <Sidebar
          isOpen={isSidebarOpen}
          onClose={() => setIsSidebarOpen(false)}
          onLogout={handleLogout}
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
