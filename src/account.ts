import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Headers,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { DataSource, FindOptionsWhere, In } from 'typeorm';
import { testMode, lab } from './config';
import { serialQueue } from './database';
import { CreateUserDto, LoginDto, UpdateUserDto } from './dto';
import { AppliedEvent, User } from './entities';
import { checkPassword, hashPassword, requireInternal } from './security';
import { Bus, Cache, enqueue, startOutbox } from './transport';

export const publicUser = (u: User) => {
  const { passwordHash, passwordSalt, ...safe } = u;
  return safe;
};

export class Accounts {
  readonly serial = serialQueue();
  constructor(
    readonly db: DataSource,
    readonly cache: Cache,
  ) {}
  async byId(id: string, includeDeleted = false): Promise<User> {
    const user = await this.db.getRepository(User).findOneBy({ userId: id });
    if (!user || (!includeDeleted && user.isDeleted))
      throw new NotFoundException('Пользователь не найден');
    return user;
  }
  async create(dto: CreateUserDto): Promise<ReturnType<typeof publicUser>> {
    return this.serial(async () => {
      const repo = this.db.getRepository(User);
      if (await repo.findOne({ where: [{ login: dto.login }, { phone: dto.phone }] }))
        throw new ConflictException('Логин или телефон уже занят');
      const saved = await repo.save({
        userId: randomUUID(),
        ...dto,
        middleName: dto.middleName || '',
        ...(await hashPassword(dto.password)),
        balance: '0',
        isDeleted: false,
      });
      // Пароль не является колонкой Entity и никогда не возвращается.
      return publicUser(await this.byId(saved.userId));
    });
  }
  async verify(dto: LoginDto): Promise<{ userId: string; login: string }> {
    const u = await this.db.getRepository(User).findOneBy({ login: dto.login, isDeleted: false });
    if (!u || !(await checkPassword(dto.password, u.passwordHash)))
      throw new UnauthorizedException('Неверный логин или пароль');
    return { userId: u.userId, login: u.login };
  }
  async update(id: string, dto: UpdateUserDto): Promise<ReturnType<typeof publicUser>> {
    return this.serial(async () => {
      const user = await this.byId(id);
      const repo = this.db.getRepository(User);
      if (dto.login || dto.phone) {
        const other = await repo.find({
          where: [{ login: dto.login || user.login }, { phone: dto.phone || user.phone }],
        });
        if (other.some((u) => u.userId !== id))
          throw new ConflictException('Логин или телефон уже занят');
      }
      await this.cache.del(user.login);
      const { password, ...profile } = dto;
      Object.assign(user, profile, password ? await hashPassword(password) : {});
      await repo.save(user);
      return publicUser(user);
    });
  }
  async remove(id: string): Promise<{ deleted: boolean }> {
    return this.serial(async () => {
      const user = await this.byId(id);
      await this.cache.del(user.login);
      await this.db.getRepository(User).update(id, { isDeleted: true });
      return { deleted: true };
    });
  }
  async onSaved(event: Record<string, string>): Promise<void> {
    await this.serial(() =>
      this.db.transaction(async (manager) => {
        const previous = await manager.findOneBy(AppliedEvent, { id: event.eventId });
        if (previous) {
          await enqueue(manager, 'BalanceChanged', JSON.parse(previous.result));
          return;
        }
        const builder = manager
          .getRepository(User)
          .createQueryBuilder('u')
          .where('u.userId = :id', { id: event.userId });
        if (!testMode) builder.setLock('pessimistic_write');
        const user = await builder.getOne();
        let error = '';
        const delta = BigInt(event.amount);
        // Компенсация возвращает средства даже если профиль уже мягко удалён.
        if (!user || (user.isDeleted && event.step !== 'REFUND')) error = 'Пользователь не найден';
        else if (BigInt(user.balance) + delta < 0n) error = 'Недостаточно средств';
        else {
          user.balance = (BigInt(user.balance) + delta).toString();
          await manager.save(User, user);
        }
        const result = {
          eventId: event.eventId,
          transactionId: event.transactionId,
          step: event.step,
          status: error ? 'FAILED' : 'COMPLETED',
          error,
        };
        await manager.save(AppliedEvent, { id: event.eventId, result: JSON.stringify(result) });
        await enqueue(manager, 'BalanceChanged', result);
      }),
    );
  }
  async enableEvents(): Promise<void> {
    if (lab < 3) return;
    const bus = new Bus();
    await bus.connect('account', 'TransactionSaved', (e) => this.onSaved(e));
    startOutbox(this.db, bus, this.serial);
  }
}

export function accountController(service: Accounts) {
  @ApiTags('Account пользователи')
  @Controller()
  class AccountController {
    @Get('health') health() {
      return {
        service: 'account',
        lab,
        mode: testMode ? 'testMode SQLite и локальная очередь' : 'PostgreSQL Redis Kafka',
        ok: true,
      };
    }
    @Post('user') create(@Body() dto: CreateUserDto) {
      return service.create(dto);
    }
    @Get('user') async list(@Query() q: Record<string, string>) {
      const take = Number(q.take || 20),
        skip = Number(q.skip || 0);
      if (!Number.isInteger(take) || take < 1 || take > 100 || !Number.isInteger(skip) || skip < 0)
        throw new BadRequestException('take 1..100, skip от 0');
      const where: FindOptionsWhere<User> = { isDeleted: false };
      if (q.login) where.login = q.login;
      if (q.phone) where.phone = q.phone;
      const userIds = filterValues(q.userIds || q['userIds[]']);
      const phones = filterValues(q.phones || q['phones[]']);
      if (userIds.length) where.userId = In(userIds);
      if (phones.length) where.phone = In(phones);
      const [users, total] = await service.db
        .getRepository(User)
        .findAndCount({ where, take, skip, order: { login: 'ASC' } });
      return { items: users.map(publicUser), total };
    }
    @Get('user/:id') async one(@Param('id') id: string) {
      return publicUser(await service.byId(id));
    }
    @Patch('user/:id') update(@Param('id') id: string, @Body() dto: UpdateUserDto) {
      return service.update(id, dto);
    }
    @Delete('user/:id') remove(@Param('id') id: string) {
      return service.remove(id);
    }
    @ApiHeader({ name: 'x-internal-key', required: true })
    @Post('internal/verification')
    verify(@Body() dto: LoginDto, @Headers('x-internal-key') key: string) {
      requireInternal(key);
      return service.verify(dto);
    }
  }
  return AccountController;
}

export function filterValues(value: unknown): string[] {
  if (value === undefined) return [];
  const values = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
  if (
    !values.length ||
    values.length > 100 ||
    values.some((x) => typeof x !== 'string' || x.length > 100)
  )
    throw new BadRequestException('Некорректный фильтр');
  return values;
}
