import 'dotenv/config';

// Адаптеры SQLite и локальной очереди включаются только в автоматических тестах.
export const testMode = process.env.NODE_ENV === 'test';
export const lab = Number(process.env.LAB || 1);
export const offset = Number(process.env.PORT_OFFSET || 0);
export const accountUrl =
  process.env.ACCOUNT_URL || `http://127.0.0.1:${9000 + offset}/api/account`;

function secret(name: string): string {
  const value = process.env[name];
  if (!value && !testMode) throw new Error(`Задайте ${name} в .env`);
  return value || `only-for-local-testMode-${name}-change-for-real-deployment`;
}
export const accessSecret = secret('JWT_ACCESS_SECRET');
export const refreshSecret = secret('JWT_REFRESH_SECRET');
export const internalSecret = secret('INTERNAL_SECRET');
