'use client';

import { usePageTitle } from '@/hooks/usePageTitle';

export default function ClientPageTitle({ title }: { title: string }) {
  usePageTitle(title);
  return null;
}
