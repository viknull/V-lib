import { SignJWT, jwtVerify } from 'jose';
import bcrypt from 'bcryptjs';

const JWT_SECRET = new TextEncoder().encode(process.env.JWT_SECRET!);
const JWT_EXPIRATION = '7d';

if (!process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET is not defined');
}

export interface JwtPayload {
  userId: number;
  username: string;
}

export async function generateToken(payload: JwtPayload): Promise<string> {
  // @ts-ignore - JwtPayload совместим с JWTPayload
  const token = await new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(JWT_EXPIRATION)
    .sign(JWT_SECRET);
  return token;
}

export async function verifyToken(token: string): Promise<JwtPayload | null> {
  try {
    const { payload } = await jwtVerify(token, JWT_SECRET);
    // @ts-ignore - payload содержит userId и username
    return payload as JwtPayload;
  } catch (error) {
    console.error('[verifyToken] Error:', error);
    return null;
  }
}

export function hashPassword(password: string): string {
  return bcrypt.hashSync(password, 10);
}

export function verifyPassword(password: string, hash: string): boolean {
  return bcrypt.compareSync(password, hash);
}
