import { NextResponse } from 'next/server';
import { bookService } from '@/services/bookService';
import { ApiError, withAuth } from '@/libs/apiResponse';

const FILTER_TYPES = ['authors', 'series', 'tags'] as const;
type FilterType = typeof FILTER_TYPES[number];

function isFilterType(value: string | null): value is FilterType {
  return FILTER_TYPES.includes(value as FilterType);
}

export const GET = withAuth((request) => {
  const { searchParams } = new URL(request.url);
  const type = searchParams.get('type');
  const q = searchParams.get('q')?.trim() || '';
  const libraryId = searchParams.get('libraryId') ? Number(searchParams.get('libraryId')) : undefined;

  if (!isFilterType(type)) {
    throw new ApiError('type must be authors, series, or tags', 400);
  }

  const items = bookService.searchFilters(type, q, libraryId);
  return NextResponse.json({ items });
}, { logLabel: 'Filter search API error' });
