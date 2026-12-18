import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DataSource, MigrationInterface, QueryRunner, Table, TableIndex } from 'typeorm';
import { AppliedEvent, Operation, Outbox, User } from './entities';
import { testMode } from './config';

const textColumn = (name: string, primary = false) => ({
  name,
  type: 'varchar',
  isPrimary: primary,
});

export class Initial1700000000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    const account =
      q.connection.options.database === 'account-db' ||
      String(q.connection.options.database).includes('account');
    // В testMode имя БД задаём отдельным свойством name.
    const isAccount = q.connection.name === 'account' || account;
    if (isAccount) {
      await q.createTable(
        new Table({
          name: 'users',
          columns: [
            textColumn('userId', true),
            ...[
              'login',
              'phone',
              'firstName',
              'lastName',
              'middleName',
              'email',
              'passwordHash',
              'passwordSalt',
              'balance',
            ].map((x) => textColumn(x)),
            { name: 'isDeleted', type: 'boolean' },
          ],
        }),
      );
      await q.createIndex(
        'users',
        new TableIndex({ name: 'IDX_users_login', columnNames: ['login'], isUnique: true }),
      );
      await q.createIndex(
        'users',
        new TableIndex({ name: 'IDX_users_phone', columnNames: ['phone'], isUnique: true }),
      );
      await q.createIndex(
        'users',
        new TableIndex({ name: 'IDX_users_login_phone', columnNames: ['login', 'phone'] }),
      );
      await q.createTable(
        new Table({
          name: 'applied_events',
          columns: [textColumn('id', true), { name: 'result', type: 'text' }],
        }),
      );
    } else {
      await q.createTable(
        new Table({
          name: 'transactions',
          columns: [
            textColumn('id', true),
            ...[
              'userId',
              'amount',
              'transactionType',
              'recipient',
              'parentId',
              'status',
              'phase',
              'createdAt',
              'updatedAt',
            ].map((x) => textColumn(x)),
            { name: 'error', type: 'text' },
          ],
        }),
      );
      await q.createIndex(
        'transactions',
        new TableIndex({
          name: 'IDX_transactions_user_created',
          columnNames: ['userId', 'createdAt'],
        }),
      );
    }
    await q.createTable(
      new Table({
        name: 'outbox',
        columns: [
          textColumn('id', true),
          textColumn('topic'),
          { name: 'payload', type: 'text' },
          { name: 'sent', type: 'boolean' },
        ],
      }),
    );
  }
  async down(q: QueryRunner): Promise<void> {
    await q.dropTable('outbox');
    if (await q.hasTable('users')) {
      await q.dropTable('applied_events');
      await q.dropTable('users');
    } else await q.dropTable('transactions');
  }
}

export async function database(service: 'account' | 'transaction'): Promise<DataSource> {
  const dir = process.env.DATA_DIR || join(process.cwd(), 'data');
  if (testMode) mkdirSync(dir, { recursive: true });
  const entities = service === 'account' ? [User, AppliedEvent, Outbox] : [Operation, Outbox];
  const common = {
    name: service,
    entities,
    migrations: [Initial1700000000000],
    synchronize: false,
    logging: false,
  };
  const db = testMode
    ? new DataSource({
        ...common,
        type: 'sqljs',
        location: join(dir, `${service}.sqlite`),
        autoSave: true,
      })
    : new DataSource({
        ...common,
        type: 'postgres',
        host: process.env.DB_HOST || 'localhost',
        port: Number(process.env.DB_PORT || 5132),
        username: process.env.DB_USER || 'student',
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME || `${service}-db`,
      });
  await db.initialize();
  return db;
}

// По одному обработчику на сервис. В PostgreSQL дополнительно блокируем строку счёта.
export function serialQueue(): <T>(job: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return (job) => {
    const result = tail.then(job);
    tail = result.catch(() => undefined);
    return result;
  };
}
