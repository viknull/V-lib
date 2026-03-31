'use client';

import { FolderItem } from '@/types/library';
import { MdFolder, MdFolderOpen } from 'react-icons/md';

interface FolderCardProps {
  folder: FolderItem;
  onClick: () => void;
}

export default function FolderCard({ folder, onClick }: FolderCardProps) {
  const isVirtual = folder.type === 'virtual_folder';

  return (
    <button
      onClick={onClick}
      className="flex flex-col items-center gap-2 p-4 rounded-xl bg-base-100 hover:bg-base-200 border border-base-200 hover:border-primary transition-all group text-left w-full"
    >
      <div className="relative">
        {isVirtual ? (
          <MdFolderOpen size={48} className="text-base-content/30" />
        ) : (
          <MdFolder size={48} className="text-primary group-hover:text-primary-focus transition-colors" />
        )}
        {folder.childCount > 0 && (
          <span className="absolute -top-1 -right-1 badge badge-xs badge-neutral">
            {folder.childCount}
          </span>
        )}
      </div>

      <div className="text-center w-full">
        <p className="text-sm font-medium truncate">{folder.name}</p>
        <p className="text-xs text-base-content/50 mt-0.5">
          {folder.bookCount} {folder.bookCount === 1 ? 'книга' : folder.bookCount < 5 ? 'книги' : 'книг'}
          {folder.childCount > 0 && ` · ${folder.childCount} папок`}
        </p>
      </div>
    </button>
  );
}
