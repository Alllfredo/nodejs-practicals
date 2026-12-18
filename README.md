# Практические работы по Node.js

Три сервиса на NestJS управляют профилями пользователей (Account), входом (Auth) и переводами между учебными счетами (Transaction).

## Запуск

Установите Node.js 22 или новее и запустите Docker Desktop. Откройте терминал в папке с `package.json` и выполните команды по очереди.

```bash
npm ci
npm run setup
docker compose up --build -d --wait
```

Команда `npm run setup` создаёт локальный файл `.env` при первом запуске. Сохраните его для повторных запусков с той же базой данных.

Откройте [проверку Account через Nginx](http://localhost:8080/api/account/health). В ответе должно быть `"ok":true`.

Запросы можно выполнить в Swagger UI — [Account](http://localhost:9000/api/account/docs), [Auth](http://localhost:9001/api/auth/docs), [Transaction](http://localhost:9002/api/transaction/docs).

## Проверка работ

После запуска контейнеров выполните нужную команду в той же папке.

| Команда | Что проверяет |
| --- | --- |
| `npm run demo:1` | Регистрацию, вход и обновление JWT |
| `npm run demo:2` | Заполнение и очистку кэша Redis |
| `npm run demo:3` | Переводы через Kafka и возврат при ошибке |
| `npm run demo:4` | Доступ к трём API через Nginx и полный сценарий перевода |

Результаты сохраняются в папке `runs`. Для остановки контейнеров с сохранением данных выполните `docker compose down`.
