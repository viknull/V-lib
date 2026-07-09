import { NextResponse } from 'next/server';
import { userService } from '@/services/userService';
import { verifyToken } from '@/libs/auth';
import { ApiError, withApi } from '@/libs/apiResponse';

export const GET = withApi(async (request) => {
  const token = request.cookies.get('auth-token')?.value;

  if (!token) {
    throw new ApiError('Unauthorized', 401);
  }

  const payload = await verifyToken(token);
  if (!payload) {
    throw new ApiError('Invalid token', 401);
  }

  if (!payload.userId) {
    throw new ApiError('Invalid token payload', 401);
  }

  const user = userService.findById(payload.userId);
  if (!user) {
    throw new ApiError('User not found', 404);
  }

  const settings = userService.getSettings(payload.userId);

  return NextResponse.json({
    user: {
      id: user.id,
      username: user.username,
    },
    settings,
  });
}, { logLabel: 'Me error' });
