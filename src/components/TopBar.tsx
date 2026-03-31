'use client';

import { MdMenu } from 'react-icons/md';
import { useLayout } from '@/context/LayoutContext';

interface TopBarProps {
  children?: React.ReactNode;
}

export default function TopBar({ children }: TopBarProps) {
  const { openSidebar } = useLayout();

  return (
    <div className="min-h-14 flex items-center py-2 overflow-hidden">
      <button
        className="btn btn-ghost btn-square lg:hidden shrink-0"
        onClick={openSidebar}
      >
        <MdMenu size={28} />
      </button>

      {children}

      <div className="flex-1" />

      <div className="avatar placeholder shrink-0">
        <div className="bg-primary text-primary-content rounded-full w-11">
          <span className="text-base font-bold">U</span>
        </div>
      </div>
    </div>
  );
}
