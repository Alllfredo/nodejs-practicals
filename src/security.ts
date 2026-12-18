import { randomBytes } from 'node:crypto';
import * as argon from 'argon2';
import { UnauthorizedException } from '@nestjs/common';
import jwt from 'jsonwebtoken';
import { accessSecret, refreshSecret, internalSecret } from './config';

export async function hashPassword(
  password: string,
): Promise<{ passwordHash: string; passwordSalt: string }> {
  const salt = randomBytes(16);
  return { passwordSalt: salt.toString('hex'), passwordHash: await argon.hash(password, { salt }) };
}
export async function checkPassword(password: string, hash: string): Promise<boolean> {
  return argon.verify(hash, password);
}
export function tokens(user: { userId: string; login: string }): {
  access: string;
  refresh: string;
} {
  const payload = { userId: user.userId, login: user.login };
  return {
    access: jwt.sign({ ...payload, kind: 'access' }, accessSecret, {
      algorithm: 'HS256',
      expiresIn: '1h',
    }),
    refresh: jwt.sign({ ...payload, kind: 'refresh' }, refreshSecret, {
      algorithm: 'HS256',
      expiresIn: '24h',
    }),
  };
}
export function verifyToken(
  token: string,
  kind: 'access' | 'refresh',
): { userId: string; login: string } {
  try {
    const payload = jwt.verify(token, kind === 'access' ? accessSecret : refreshSecret, {
      algorithms: ['HS256'],
    }) as jwt.JwtPayload;
    if (
      payload.kind !== kind ||
      typeof payload.userId !== 'string' ||
      typeof payload.login !== 'string'
    )
      throw new Error();
    return { userId: payload.userId, login: payload.login };
  } catch {
    throw new UnauthorizedException('Некорректный или просроченный токен');
  }
}
export function requireInternal(key: string | undefined): void {
  if (key !== internalSecret) throw new UnauthorizedException('Внутренний метод сервиса');
}
