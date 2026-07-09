import React from 'react';

export function IconScrollVertical({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" xmlns="http://www.w3.org/2000/svg">
      {/* Верхняя страница */}
      <line x1="4" y1="2" x2="4" y2="9" />
      <line x1="16" y1="2" x2="16" y2="9" />
      {/* Разрыв между страницами */}
      <line x1="4" y1="9" x2="16" y2="9" />
      <line x1="4" y1="11" x2="16" y2="11" />
      {/* Нижняя страница */}
      <line x1="4" y1="11" x2="4" y2="18" />
      <line x1="16" y1="11" x2="16" y2="18" />
    </svg>
  );
}
