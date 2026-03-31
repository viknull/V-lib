'use client';

import { createContext, useContext } from 'react';

interface LayoutContextType {
  openSidebar: () => void;
}

const LayoutContext = createContext<LayoutContextType>({ openSidebar: () => {} });

export const LayoutProvider = LayoutContext.Provider;
export const useLayout = () => useContext(LayoutContext);
