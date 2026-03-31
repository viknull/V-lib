import { NextRequest, NextResponse } from 'next/server';
import { verifyToken } from '@/libs/auth';

type AuthSuccess = { userId: number; username: string };

/**
 * Checks auth token from request cookies.
 * Returns { userId, username } on success, or a NextResponse (401) on failure.
 */
export async function requireAuth(
  request: NextRequest
): Promise<AuthSuccess | NextResponse> {
  const token = request.cookies.get('auth-token')?.value;
  if (!token) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const payload = await verifyToken(token);
  if (!payload?.userId) {
    return NextResponse.json({ error: 'Invalid token' }, { status: 401 });
  }
  return { userId: payload.userId, username: payload.username };
}
