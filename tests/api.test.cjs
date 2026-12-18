const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('Четыре практические: пользователи, JWT, кеш и Saga', { timeout: 60000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'practicals-'));
  const child = spawn(process.execPath, ['dist/main.js'], {
    env: {
      ...process.env,
      NODE_ENV: 'test',
      LAB: '3',
      PORT_OFFSET: '1000',
      ACCOUNT_URL: 'http://127.0.0.1:10000/api/account',
      DATA_DIR: dir,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (x) => (logs += x));
  child.stderr.on('data', (x) => (logs += x));
  t.after(async () => {
    child.kill();
    await sleep(300);
    rmSync(dir, { recursive: true, force: true });
  });
  const account = 'http://127.0.0.1:10000/api/account';
  const auth = 'http://127.0.0.1:10001/api/auth';
  const tx = 'http://127.0.0.1:10002/api/transaction';
  async function request(url, method = 'GET', body, token) {
    const r = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, body: await r.json() };
  }
  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error('Server exited: ' + logs);
    try {
      if ((await request(tx + '/health')).status === 200) {
        ready = true;
        break;
      }
    } catch {}
    await sleep(150);
  }
  assert.ok(ready, logs);
  const user = (login, phone) => ({
    login,
    phone,
    password: 'Password123!',
    firstName: 'Иван',
    lastName: 'Иванов',
    middleName: 'Иванович',
    email: login + '@example.test',
  });
  const a = await request(account + '/user', 'POST', user('ivan', '79001110101'));
  const b = await request(account + '/user', 'POST', user('petr', '79001110102'));
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  const aid = a.body.userId,
    bid = b.body.userId;
  assert.ok(aid);
  assert.ok(!JSON.stringify(a.body).includes('password'));
  assert.equal((await request(account + '/user?userIds[]=' + aid)).body.total, 1);
  assert.equal((await request(account + '/user?phones=' + b.body.phone)).body.items[0].userId, bid);
  assert.equal((await request(account + '/user', 'POST', user('ivan', '79001110103'))).status, 409);
  assert.equal((await request(account + '/user', 'POST', { login: 'x' })).status, 400);
  assert.equal(
    (await request(account + '/user/' + aid, 'PATCH', { balance: '99999' })).status,
    400,
  );
  const first = await request(auth + '/login', 'POST', { login: 'ivan', password: 'Password123!' });
  assert.equal(first.status, 201);
  assert.ok(first.body.access);
  assert.ok(first.body.refresh);
  assert.equal(
    (await request(auth + '/login', 'POST', { login: 'ivan', password: 'wrong' })).status,
    401,
  );
  const second = await request(auth + '/login', 'POST', {
    login: 'ivan',
    password: 'Password123!',
  });
  assert.equal(second.status, 201);
  const diag = (await request(auth + '/cache/ivan')).body;
  assert.ok(diag.hits >= 1);
  assert.ok(diag.misses >= 1);
  assert.equal(diag.userId, aid);
  assert.equal(
    (await request(auth + '/refresh/token', 'POST', { refresh: first.body.refresh })).status,
    201,
  );
  assert.equal(
    (await request(auth + '/refresh/token', 'POST', { refresh: first.body.access })).status,
    401,
  );
  assert.equal((await request(account + '/user/' + aid, 'GET', undefined, 'bad')).status, 200);
  assert.equal(
    (await request(tx, 'POST', { userId: aid, amount: '100', transactionType: 'DEPOSIT' })).status,
    401,
  );
  async function operation(body, token = first.body.access) {
    const made = await request(tx, 'POST', body, token);
    assert.equal(made.status, 201, JSON.stringify(made));
    for (let i = 0; i < 80; i++) {
      const r = await request(tx + '/' + made.body.id);
      if (['COMPLETED', 'FAILED'].includes(r.body.status)) return r.body;
      await sleep(50);
    }
    throw new Error('Saga timeout ' + logs);
  }
  assert.equal(
    (
      await request(
        tx,
        'POST',
        { userId: aid, amount: '1.5', transactionType: 'DEPOSIT' },
        first.body.access,
      )
    ).status,
    400,
  );
  assert.equal(
    (await operation({ userId: aid, amount: '10000', transactionType: 'DEPOSIT' })).status,
    'COMPLETED',
  );
  assert.equal(
    (await operation({ userId: aid, amount: '15000', transactionType: 'WITHDRAWL' })).status,
    'FAILED',
  );
  assert.equal((await request(account + '/user/' + aid)).body.balance, '10000');
  assert.equal(
    (await operation({ userId: aid, recipient: bid, amount: '2500', transactionType: 'TRANSFER' }))
      .status,
    'COMPLETED',
  );
  assert.equal((await request(account + '/user/' + aid)).body.balance, '7500');
  assert.equal((await request(account + '/user/' + bid)).body.balance, '2500');
  assert.equal(
    (
      await operation({
        userId: aid,
        recipient: '00000000-0000-4000-8000-000000000000',
        amount: '1000',
        transactionType: 'TRANSFER',
      })
    ).status,
    'FAILED',
  );
  assert.equal(
    (await request(account + '/user/' + aid)).body.balance,
    '7500',
    'compensation returns money',
  );
  assert.equal((await request(account + '/user/' + bid)).body.balance, '2500');
  const history = (await request(tx + '?userId=' + aid)).body;
  assert.ok(history.total >= 4);
  assert.ok(history.items.some((x) => x.status === 'FAILED'));
  assert.equal((await request(tx + '?status=FAILED&userIds[]=' + aid)).body.total, 2);
  assert.equal(
    (await request(account + '/user/' + aid, 'PATCH', { login: 'ivan-new' })).status,
    200,
  );
  assert.equal((await request(auth + '/cache/ivan')).body.userId, null);
  assert.equal(
    (await request(auth + '/login', 'POST', { login: 'ivan', password: 'Password123!' })).status,
    401,
  );
  const relogin = await request(auth + '/login', 'POST', {
    login: 'ivan-new',
    password: 'Password123!',
  });
  assert.equal(relogin.status, 201);
  assert.equal((await request(account + '/user/' + aid, 'DELETE')).status, 200);
  assert.equal((await request(auth + '/cache/ivan-new')).body.userId, null);
  assert.equal(
    (await request(auth + '/refresh/token', 'POST', { refresh: relogin.body.refresh })).status,
    401,
  );
  assert.equal(
    (await request(auth + '/login', 'POST', { login: 'ivan-new', password: 'Password123!' }))
      .status,
    401,
  );
  assert.ok((await request(tx + '?userId=' + aid)).body.total >= 4);
});
