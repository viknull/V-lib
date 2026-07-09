import { NextRequest, NextResponse } from 'next/server';
import { verifyToken } from '@/libs/auth';

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Игнорируем API маршруты, статику и RSC-запросы
  if (
    pathname.startsWith('/api') ||
    pathname.startsWith('/_next') ||
    pathname.includes('.') ||
    request.headers.get('rsc') ||
    request.nextUrl.searchParams.has('_rsc')
  ) {
    return NextResponse.next();
  }

  const token = request.cookies.get('auth-token')?.value;

  // Разрешаем доступ к debug странице в development
  if (pathname === '/debug' && process.env.NODE_ENV === 'development') {
    return NextResponse.next();
  }

  // Разрешаем доступ к странице login
  if (pathname === '/login' || pathname === '/offline') {
    return NextResponse.next();
  }

  if (!token) {
    const loginUrl = new URL('/login', request.url);
    loginUrl.search = ''; // Очищаем query параметры
    return NextResponse.redirect(loginUrl);
  }

  const payload = await verifyToken(token);
  if (!payload) {
    const loginUrl = new URL('/login', request.url);
    loginUrl.search = ''; // Очищаем query параметры
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)'],
};
