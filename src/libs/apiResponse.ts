import { NextResponse } from 'next/server';

export function jsonError(message: string, status = 400): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

export function internalError(): NextResponse {
  return jsonError('Internal server error', 500);
}

export function parsePositiveInt(value: string | null | undefined): number | null {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export function parseNullablePositiveInt(value: string | null | undefined): number | null {
  if (value == null || value === '' || value === 'null') return null;
  return parsePositiveInt(value);
}

export function parseBoundedInt(
  value: string | null | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number(value ?? fallback);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(parsed)));
}
