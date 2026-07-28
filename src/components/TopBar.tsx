'use client';

import { useMemo } from 'react';
import { MdLogout, MdMenu, MdPerson } from 'react-icons/md';
import { useLayout } from '@/context/LayoutContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';

interface TopBarProps {
  children?: React.ReactNode;
}

export default function TopBar({ children }: TopBarProps) {
  const { openSidebar, logout } = useLayout();
  const { user } = useCurrentUser();
  const username = user?.username || 'User';

  const userInitial = useMemo(() => username.trim().charAt(0).toUpperCase() || 'U', [username]);

  return (
    <div className="min-h-14 flex items-center py-2 overflow-visible">
      <button
        className="btn btn-ghost btn-square lg:hidden shrink-0"
        onClick={openSidebar}
      >
        <MdMenu size={28} />
      </button>

      {children}

      <div className="flex-1" />

      <div className="dropdown dropdown-end shrink-0">
        <div
          tabIndex={0}
          role="button"
          className="btn btn-ghost btn-circle avatar avatar-placeholder"
          title={username}
        >
          <div className="bg-primary text-primary-content rounded-full w-11">
            <span className="text-base font-bold">{userInitial}</span>
          </div>
        </div>
        <ul
          tabIndex={0}
          className="dropdown-content menu z-[60] mt-2 w-56 rounded-box border border-base-200 bg-base-100 p-2 shadow"
        >
          <li className="menu-title">
            <span className="flex items-center gap-2">
              <MdPerson size={16} />
              {username}
            </span>
          </li>
          <li>
            <button onClick={logout} className="text-error">
              <MdLogout size={18} />
              <span>Выйти</span>
            </button>
          </li>
        </ul>
      </div>
    </div>
  );
}
