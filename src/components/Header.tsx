'use client';

import { useState } from 'react';
import { MdMenu, MdSearch, MdNotifications } from 'react-icons/md';

interface HeaderProps {
  onMenuClick: () => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
}

export default function Header({ onMenuClick, searchQuery, onSearchChange }: HeaderProps) {
  return (
    <header className="h-16 bg-base-100 shadow-md flex items-center px-4 gap-4">
      {/* Кнопка меню для мобильных */}
      <button 
        className="btn btn-ghost btn-square lg:hidden"
        onClick={onMenuClick}
      >
        <MdMenu size={24} />
      </button>

      {/* Логотип для десктопа */}
      <div className="hidden lg:block text-xl font-bold text-primary">
        📚 BookLib
      </div>

      {/* Поиск */}
      <div className="flex-1 max-w-2xl">
        <div className="form-control">
          <div className="input-group relative">
            <input
              type="text"
              placeholder="Поиск книг, авторов..."
              className="input input-bordered w-full pl-10"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
            />
            <MdSearch 
              className="absolute left-3 top-1/2 -translate-y-1/2 text-base-content/50" 
              size={20} 
            />
          </div>
        </div>
      </div>

      {/* Правая часть */}
      <div className="flex items-center gap-2">
        <button className="btn btn-ghost btn-square">
          <MdNotifications size={24} />
        </button>
        
        <div className="avatar placeholder">
          <div className="bg-primary text-primary-content rounded-full w-10">
            <span className="text-lg font-bold">U</span>
          </div>
        </div>
      </div>
    </header>
  );
}
