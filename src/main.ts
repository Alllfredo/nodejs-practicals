import 'reflect-metadata';
import { Module, Type, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { accountController, Accounts } from './account';
import { Authentication, authController } from './auth';
import { testMode, lab, offset } from './config';
import { database } from './database';
import { Cache } from './transport';
import { transactionController, Transactions } from './transaction';

async function launch(service: string, controller: Type<unknown>, port: number): Promise<void> {
  @Module({ controllers: [controller] })
  class AppModule {}
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn'] });
  app.setGlobalPrefix(`api/${service}`);
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  const doc = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle(`Практическая ${lab} ${service}`)
      .setDescription('Учебный проект по книге Юлии Поповой. Суммы в целых копейках.')
      .setVersion('1.0')
      .addBearerAuth()
      .build(),
  );
  SwaggerModule.setup(`api/${service}/docs`, app, doc);
  await app.listen(port, '0.0.0.0');
  console.log(`${service}: http://localhost:${port}/api/${service}/docs`);
}

async function main(): Promise<void> {
  const selected = process.env.SERVICE;
  const services = selected
    ? [selected]
    : lab >= 3
      ? ['account', 'auth', 'transaction']
      : ['account', 'auth'];
  for (const service of services) {
    if (service === 'account') {
      const db = await database('account');
      await db.runMigrations();
      const cache = new Cache();
      await cache.connect();
      const account = new Accounts(db, cache);
      await account.enableEvents();
      await launch('account', accountController(account), 9000 + offset);
    } else if (service === 'auth') {
      const cache = new Cache();
      await cache.connect();
      await launch('auth', authController(new Authentication(cache)), 9001 + offset);
    } else if (service === 'transaction') {
      const db = await database('transaction');
      await db.runMigrations();
      const transaction = new Transactions(db);
      await transaction.enableEvents();
      await launch('transaction', transactionController(transaction), 9002 + offset);
    } else throw new Error('Неизвестный SERVICE: ' + service);
  }
  console.log(
    `Практическая ${lab}. ${testMode ? 'ТЕСТОВЫЕ АДАПТЕРЫ, НЕ РЕАЛЬНЫЕ СЕРВИСЫ' : 'Настоящие PostgreSQL / Redis / Kafka по этапу'}`,
  );
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
