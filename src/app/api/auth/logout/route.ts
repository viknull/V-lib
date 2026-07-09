import { NextResponse } from 'next/server';
import { withApi } from '@/libs/apiResponse';
import { authCookieOptions } from '@/libs/authCookie';

export const POST = withApi((request) => {
  const response = NextResponse.json({ success: true });

  response.cookies.set('auth-token', '', authCookieOptions(request, 0));

  return response;
}, { logLabel: 'Logout error' });
