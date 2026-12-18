process.env.NODE_ENV = 'test';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { database } = require('../dist/database');
const { Accounts } = require('../dist/account');
const { Cache } = require('../dist/transport');
const { User } = require('../dist/entities');

test('Повтор Kafka-события не меняет баланс дважды, параллельные списания не создают минус', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'practical-db-'));
  process.env.DATA_DIR = dir;
  const db = await database('account');
  try {
    await db.runMigrations();
    const service = new Accounts(db, new Cache());
    const user = await service.create({
      login: 'ivan',
      phone: '79001110101',
      password: 'Password123!',
      firstName: 'Иван',
      lastName: 'Иванов',
      email: 'ivan@example.test',
    });
    const event = {
      eventId: 'deposit:1',
      transactionId: 'operation:1',
      userId: user.userId,
      amount: '10000',
      step: 'SINGLE',
    };
    await service.onSaved(event);
    await service.onSaved(event);
    assert.equal((await service.byId(user.userId)).balance, '10000');
    await Promise.all(
      [1, 2].map((n) => service.onSaved({ ...event, eventId: 'withdraw:' + n, amount: '-7500' })),
    );
    assert.equal((await service.byId(user.userId)).balance, '2500');
    const raw = await db.getRepository(User).findOneBy({ userId: user.userId });
    assert.ok(raw.passwordHash.startsWith('$argon2'));
    assert.notEqual(raw.passwordHash, 'Password123!');
    assert.ok(!('password' in user));
    assert.ok(!('passwordHash' in user));
  } finally {
    await db.destroy();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Миграции account и transaction выполняются, откатываются и выполняются повторно', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'practical-migration-'));
  process.env.DATA_DIR = dir;
  try {
    for (const name of ['account', 'transaction']) {
      const db = await database(name);
      try {
        assert.equal((await db.runMigrations()).length, 1);
        assert.equal((await db.runMigrations()).length, 0);
        await db.undoLastMigration();
        const q = db.createQueryRunner();
        assert.equal(await q.hasTable(name === 'account' ? 'users' : 'transactions'), false);
        await q.release();
        assert.equal((await db.runMigrations()).length, 1);
      } finally {
        await db.destroy();
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
