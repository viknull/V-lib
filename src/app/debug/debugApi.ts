import type { Book, BookSection, ReadingProgress } from '@/types';

export interface DebugBookData {
  sections: BookSection[];
  progress: ReadingProgress | null;
}

export interface DebugProgressPayload {
  cfi: string | null;
  sectionIndex: number;
  fraction: number;
  scrollPosition: number;
}

async function readJson(response: Response): Promise<any> {
  return response.json().catch(() => ({}));
}

export async function fetchDebugBooks(): Promise<Book[]> {
  const response = await fetch('/api/books');
  if (!response.ok) {
    throw new Error('Failed to load books');
  }

  const data = await readJson(response);
  return data.books ?? [];
}

export async function fetchDebugBookProgress(bookId: number): Promise<ReadingProgress | null> {
  const response = await fetch(`/api/books/${bookId}/progress`);
  if (!response.ok) {
    throw new Error('Failed to load progress');
  }

  const data = await readJson(response);
  return data.progress ?? null;
}

export async function fetchDebugBookData(bookId: number): Promise<DebugBookData> {
  const sectionsResponse = await fetch(`/api/books/${bookId}/sections`);
  if (!sectionsResponse.ok) {
    throw new Error('Failed to load sections');
  }

  const sectionsData = await readJson(sectionsResponse);
  return {
    sections: sectionsData.sections ?? [],
    progress: await fetchDebugBookProgress(bookId),
  };
}

export async function fetchDebugSectionContent(bookId: number, index: number): Promise<string> {
  const response = await fetch(`/api/books/${bookId}/sections/${index}/content`);
  if (!response.ok) {
    throw new Error('Failed to load section');
  }

  const data = await readJson(response);
  return data.content?.substring(0, 500) || 'No content';
}

export async function saveDebugProgress(bookId: number, payload: DebugProgressPayload): Promise<ReadingProgress | null> {
  const response = await fetch(`/api/books/${bookId}/progress`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error('Failed to save progress');
  }

  return fetchDebugBookProgress(bookId);
}
