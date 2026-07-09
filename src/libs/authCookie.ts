import type { NextRequest } from 'next/server';

const AUTH_COOKIE_MAX_AGE = 60 * 60 * 24 * 7; // 7 days

export function isSecureRequest(request: NextRequest): boolean {
  const forwardedProto = request.headers.get('x-forwarded-proto');
  const protocol = forwardedProto?.split(',')[0]?.trim() || request.nextUrl.protocol.replace(':', '');

  return protocol === 'https';
}

export function authCookieOptions(request: NextRequest, maxAge = AUTH_COOKIE_MAX_AGE) {
  return {
    httpOnly: true,
    secure: isSecureRequest(request),
    sameSite: 'lax' as const,
    maxAge,
    path: '/',
  };
}
