import { NextRequest, NextResponse } from 'next/server';
import { authCookieOptions } from '@/libs/authCookie';

export async function POST(request: NextRequest) {
  const response = NextResponse.json({ success: true });
  
  response.cookies.set('auth-token', '', authCookieOptions(request, 0));

  return response;
}
