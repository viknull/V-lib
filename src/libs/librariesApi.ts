import type { Library } from '@/types/library';

export async function fetchLibrariesList(): Promise<Library[]> {
  const response = await fetch('/api/libraries');
  if (!response.ok) {
    throw new Error('Failed to load libraries');
  }

  const data = await response.json();
  return data.libraries || [];
}
