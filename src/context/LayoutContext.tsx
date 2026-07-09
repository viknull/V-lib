'use client';

import { createContext, useContext } from 'react';

interface LayoutContextType {
  openSidebar: () => void;
  logout: () => void;
}

const LayoutContext = createContext<LayoutContextType>({
  openSidebar: () => {},
  logout: () => {},
});

export const LayoutProvider = LayoutContext.Provider;
export const useLayout = () => useContext(LayoutContext);
