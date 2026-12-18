import 'reflect-metadata';
import { database } from './database';

async function main(): Promise<void> {
  const service = process.env.SERVICE;
  if (service !== 'account' && service !== 'transaction')
    throw new Error('Задайте SERVICE=account или SERVICE=transaction');
  const db = await database(service);
  try {
    if (process.argv[2] === 'down') await db.undoLastMigration();
    else await db.runMigrations();
    console.log('Миграция выполнена:', service, process.argv[2] || 'up');
  } finally {
    await db.destroy();
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
