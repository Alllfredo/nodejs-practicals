const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const lab = Number(process.argv[2] || 1);
const origin = process.env.API_ORIGIN;
const account = `${origin || 'http://127.0.0.1:9000'}/api/account`;
const auth = `${origin || 'http://127.0.0.1:9001'}/api/auth`;
const tx = `${origin || 'http://127.0.0.1:9002'}/api/transaction`;
const records = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(label, url, method = 'GET', body, token) {
  const r = await fetch(url, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: 'Bearer ' + token } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(10000),
  });
  const result = await r.json();
  const safe = { ...result };
  for (const key of ['access', 'refresh'])
    if (safe[key]) safe[key] = `[получен JWT, ${safe[key].length} символов]`;
  records.push({ step: label, method, url, status: r.status, response: safe });
  console.log(`${label}: HTTP ${r.status}`);
  return { status: r.status, body: result };
}
async function main() {
  const health = (await call('Готовность Account', account + '/health')).body;
  if (health.mode?.includes('TEST') || health.mode?.includes('Тест'))
    throw new Error('Для демонстрации нужны настоящие зависимости');
  await call('Готовность Auth', auth + '/health');
  if (lab >= 3) await call('Готовность Transaction', tx + '/health');
  if (lab === 4) {
    for (const s of ['account', 'auth', 'transaction'])
      assert.equal(
        (await call('Nginx ' + s, `${origin || 'http://127.0.0.1:8080'}/api/${s}/health`)).status,
        200,
      );
  }
  const suffix = Date.now().toString(36);
  const phone = Date.now().toString().slice(-9);
  const user = (name, n) => ({
    login: name + suffix,
    phone: '79' + phone.slice(0, 8) + n,
    password: 'Password123!',
    firstName: name === 'ivan' ? 'Иван' : 'Пётр',
    lastName: 'Учебный',
    middleName: '',
    email: name + suffix + '@example.test',
  });
  const input = user('ivan', 1),
    inputB = user('petr', 2);
  const a = (await call('Создать Ивана', account + '/user', 'POST', input)).body;
  const b = (await call('Создать Петра', account + '/user', 'POST', inputB)).body;
  assert.ok(a.userId && b.userId);
  assert.equal(
    (await call('Повторный логин запрещён', account + '/user', 'POST', input)).status,
    409,
  );
  const one = await call('Первый вход', auth + '/login', 'POST', {
    login: input.login,
    password: input.password,
  });
  assert.equal(one.status, 201);
  assert.equal(
    (
      await call('Неверный пароль', auth + '/login', 'POST', {
        login: input.login,
        password: 'wrong',
      })
    ).status,
    401,
  );
  await call('Обновить токены', auth + '/refresh/token', 'POST', { refresh: one.body.refresh });
  await call('Список пользователей', account + '/user?take=5');
  await call('Изменить имя', account + '/user/' + a.userId, 'PATCH', {
    firstName: 'Иван изменённый',
  });
  if (lab >= 2) {
    await call('Повторный вход для заполнения кеша', auth + '/login', 'POST', {
      login: input.login,
      password: input.password,
    });
    await call('Вход с попаданием в кеш', auth + '/login', 'POST', {
      login: input.login,
      password: input.password,
    });
    const cache = (await call('Ключ Redis', auth + '/cache/' + input.login)).body;
    assert.equal(cache.transport, 'Redis');
    assert.equal(cache.userId, a.userId);
    assert.equal(
      (
        await call('Неверный пароль при наличии кеша', auth + '/login', 'POST', {
          login: input.login,
          password: 'wrong',
        })
      ).status,
      401,
    );
  }
  if (lab >= 3) {
    async function op(label, amount, transactionType, recipient) {
      const made = await call(
        label,
        tx,
        'POST',
        { userId: a.userId, amount, transactionType, ...(recipient ? { recipient } : {}) },
        one.body.access,
      );
      assert.equal(made.status, 201);
      let row;
      for (let i = 0; i < 120; i++) {
        const r = await fetch(tx + '/' + made.body.id);
        row = await r.json();
        if (row.status !== 'IN_PROGRESS') break;
        await sleep(500);
      }
      records.push({ step: label + ' итог', response: row });
      console.log('  Итог:', row.status, row.error || '');
      return row;
    }
    assert.equal((await op('Пополнение 100 рублей', '10000', 'DEPOSIT')).status, 'COMPLETED');
    assert.equal((await op('Отказ списать 150 рублей', '15000', 'WITHDRAWL')).status, 'FAILED');
    assert.equal((await op('Перевод 25 рублей', '2500', 'TRANSFER', b.userId)).status, 'COMPLETED');
    assert.equal(
      (await op('Ошибка получателя и компенсация', '1000', 'TRANSFER', randomUUID())).status,
      'FAILED',
    );
    assert.equal((await call('Баланс Ивана', account + '/user/' + a.userId)).body.balance, '7500');
    assert.equal((await call('Баланс Петра', account + '/user/' + b.userId)).body.balance, '2500');
    await call('История операций', tx + '?userId=' + a.userId);
  }
  await call('Удалить Ивана', account + '/user/' + a.userId, 'DELETE');
  if (lab >= 2)
    assert.equal(
      (await call('Кеш после удаления', auth + '/cache/' + input.login)).body.userId,
      null,
    );
  assert.equal(
    (
      await call('Вход удалённого пользователя', auth + '/login', 'POST', {
        login: input.login,
        password: input.password,
      })
    ).status,
    401,
  );
  console.log('Сценарий выполнен. Для повторного показа создаются новые учебные пользователи.');
}
main()
  .catch((e) => {
    records.push({ error: e.message });
    console.error('Проверка прервана:', e.message);
    process.exitCode = 1;
  })
  .finally(() => {
    const dir = path.join(__dirname, '..', 'runs');
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, `lab-${lab}-${Date.now()}.json`);
    fs.writeFileSync(
      target,
      JSON.stringify(
        { lab, date: new Date().toISOString(), ok: !process.exitCode, records },
        null,
        2,
      ),
    );
    console.log('Протокол:', target);
  });
