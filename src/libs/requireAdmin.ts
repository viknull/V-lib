import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/libs/requireAuth';

type AdminAuthSuccess = { userId: number; username: string };

/**
 * Checks auth token and verifies the user is 'admin'.
 * Returns { userId, username } on success, or a NextResponse (401/403) on failure.
 */
export async function requireAdmin(
  request: NextRequest
): Promise<AdminAuthSuccess | NextResponse> {
  const auth = await requireAuth(request);
  if (auth instanceof NextResponse) return auth;

  if (auth.username !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  return auth;
}
