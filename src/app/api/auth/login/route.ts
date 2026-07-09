import { NextRequest, NextResponse } from 'next/server';
import { userService } from '@/services/userService';
import { verifyPassword, generateToken } from '@/libs/auth';
import { authCookieOptions } from '@/libs/authCookie';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { username, password } = body;

    if (!username || !password) {
      return NextResponse.json(
        { error: 'Username and password are required' },
        { status: 400 }
      );
    }

    const user = userService.findByUsername(username);
    if (!user) {
      return NextResponse.json(
        { error: 'Invalid credentials' },
        { status: 401 }
      );
    }

    // better-sqlite3 returns snake_case (password_hash), not camelCase
    const passwordHash = (user as any).password_hash || user.passwordHash;
    const isValid = verifyPassword(password, passwordHash);
    if (!isValid) {
      return NextResponse.json(
        { error: 'Invalid credentials' },
        { status: 401 }
      );
    }

    const token = await generateToken({
      userId: user.id,
      username: user.username,
    });

    const response = NextResponse.json({
      user: {
        id: user.id,
        username: user.username,
      },
      token,
    });

    response.cookies.set('auth-token', token, authCookieOptions(request));

    return response;
  } catch (error) {
    console.error('Login error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
