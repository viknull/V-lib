import { NextResponse } from 'next/server';
import { userService } from '@/services/userService';
import { verifyPassword, generateToken } from '@/libs/auth';
import { authCookieOptions } from '@/libs/authCookie';
import { ApiError, withApi } from '@/libs/apiResponse';

type UserPasswordRow = {
  passwordHash?: string;
  password_hash?: string;
};

export const POST = withApi(async (request) => {
  const body = await request.json();
  const { username, password } = body;

  if (!username || !password) {
    throw new ApiError('Username and password are required', 400);
  }

  const user = userService.findByUsername(username);
  if (!user) {
    throw new ApiError('Invalid credentials', 401);
  }

  // better-sqlite3 returns snake_case (password_hash), not camelCase
  const passwordHash = (user as UserPasswordRow).password_hash || user.passwordHash;
  const isValid = verifyPassword(password, passwordHash);
  if (!isValid) {
    throw new ApiError('Invalid credentials', 401);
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
}, { logLabel: 'Login error' });
