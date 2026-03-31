'use client';

import { MdLogout, MdAddCircle, MdSearch } from 'react-icons/md';

interface LibraryHeaderProps {
  onLogout: () => void;
  onUpload: (file: File) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  uploading: boolean;
}

export default function LibraryHeader({
  onLogout,
  onUpload,
  searchQuery,
  onSearchChange,
  uploading,
}: LibraryHeaderProps) {
  return (
    <header className="navbar bg-base-100 shadow-md">
      <div className="flex-1">
        <a className="btn btn-ghost text-xl">📚 Book Library</a>
      </div>
      
      <div className="flex-none gap-2">
        <div className="form-control">
          <div className="input-group">
            <input
              type="text"
              placeholder="Search books..."
              className="input input-bordered w-24 md:w-auto"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
            />
          </div>
        </div>

        <label className="btn btn-primary btn-square" title="Upload book">
          {uploading ? (
            <span className="loading loading-spinner"></span>
          ) : (
            <MdAddCircle size={24} />
          )}
          <input
            type="file"
            accept=".epub,.fb2,.fbz,.pdf,.mobi,.azw,.azw3,.cbz,.txt,.md"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onUpload(file);
            }}
            className="hidden"
            disabled={uploading}
          />
        </label>

        <button className="btn btn-ghost btn-square" onClick={onLogout} title="Logout">
          <MdLogout size={24} />
        </button>
      </div>
    </header>
  );
}
