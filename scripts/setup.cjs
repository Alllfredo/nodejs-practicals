const fs = require('node:fs');
const { randomBytes } = require('node:crypto');
const path = require('node:path');
const root = path.join(__dirname, '..');
const target = path.join(root, '.env');
if (fs.existsSync(target)) console.log('.env уже существует, настройки сохранены.');
else {
  const key = () => randomBytes(32).toString('hex');
  fs.writeFileSync(
    target,
    `NODE_ENV=local\nDB_HOST=127.0.0.1\nDB_PORT=5132\nDB_USER=student\nDB_PASSWORD=${key()}\nREDIS_URL=redis://127.0.0.1:6379\nKAFKA_BROKERS=127.0.0.1:29092\nACCOUNT_URL=http://127.0.0.1:9000/api/account\nJWT_ACCESS_SECRET=${key()}\nJWT_REFRESH_SECRET=${key()}\nINTERNAL_SECRET=${key()}\n`,
  );
  console.log('Создан .env с отдельными случайными ключами. Не отправляйте его вместе с отчётом.');
}
