const { spawn, spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const root = path.join(__dirname, '..');
process.chdir(root);
const lab = Number(process.argv[2]);
if (![1, 2, 3].includes(lab)) throw new Error('Номер практической: 1, 2 или 3');
if (!fs.existsSync('.env')) {
  console.error('Сначала npm run setup и запустите инфраструктуру по README.');
  process.exit(1);
}
const build = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc'], {
  stdio: 'inherit',
});
if (build.status !== 0) process.exit(1);
const children = (lab >= 3 ? ['account', 'auth', 'transaction'] : ['account', 'auth']).map(
  (service) =>
    spawn(process.execPath, ['dist/main.js'], {
      cwd: root,
      env: {
        ...process.env,
        NODE_ENV: 'local',
        SERVICE: service,
        LAB: String(lab),
        DB_NAME: service === 'transaction' ? 'transaction-db' : 'account-db',
      },
      stdio: 'inherit',
    }),
);
let closing = false;
function stop(code = 0) {
  if (closing) return;
  closing = true;
  for (const c of children) c.kill();
  setTimeout(() => process.exit(code), 200);
}
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
for (const c of children)
  c.on('exit', (code) => {
    if (!closing) stop(code || 1);
  });
