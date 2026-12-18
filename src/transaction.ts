import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  NotFoundException,
  Param,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { DataSource, EntityManager, FindOptionsWhere, In } from 'typeorm';
import { filterValues } from './account';
import { testMode, lab } from './config';
import { serialQueue } from './database';
import { TransactionDto } from './dto';
import { Operation } from './entities';
import { verifyToken } from './security';
import { Bus, enqueue, startOutbox } from './transport';

export class Transactions {
  readonly serial = serialQueue();
  constructor(readonly db: DataSource) {}
  private async command(
    manager: EntityManager,
    row: Operation,
    step: string,
    userId: string,
    amount: string,
  ): Promise<void> {
    await enqueue(manager, 'TransactionSaved', {
      eventId: `${row.id}:${step}`,
      transactionId: row.id,
      step,
      userId,
      amount,
    });
  }
  async create(dto: TransactionDto): Promise<Operation> {
    if (dto.transactionType === 'TRANSFER' && (!dto.recipient || dto.recipient === dto.userId))
      throw new BadRequestException('Укажите другого получателя');
    return this.serial(() =>
      this.db.transaction(async (manager) => {
        const transfer = dto.transactionType === 'TRANSFER';
        const amount =
          dto.transactionType === 'DEPOSIT' ? dto.amount : (-BigInt(dto.amount)).toString();
        const root = manager.create(Operation, {
          id: randomUUID(),
          userId: dto.userId,
          amount,
          transactionType: dto.transactionType,
          recipient: dto.recipient || '',
          parentId: '',
          status: 'IN_PROGRESS',
          phase: transfer ? 'DEBIT' : 'SINGLE',
          error: '',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        await manager.save(root);
        if (transfer)
          await manager.save(Operation, {
            ...root,
            id: randomUUID(),
            userId: dto.recipient,
            recipient: dto.userId,
            amount: dto.amount,
            parentId: root.id,
            phase: 'WAITING',
          });
        await this.command(manager, root, root.phase, root.userId, amount);
        return root;
      }),
    );
  }
  async onChanged(event: Record<string, string>): Promise<void> {
    await this.serial(() =>
      this.db.transaction(async (manager) => {
        const root = await manager.findOneBy(Operation, { id: event.transactionId });
        if (!root || root.phase !== event.step || root.status !== 'IN_PROGRESS') return;
        const ok = event.status === 'COMPLETED';
        const finish = async (status: string, error = '') => {
          root.status = status;
          root.phase = 'DONE';
          root.error = error;
          root.updatedAt = new Date().toISOString();
          await manager.save(root);
          await manager.update(
            Operation,
            { parentId: root.id },
            { status, phase: 'DONE', error, updatedAt: root.updatedAt },
          );
        };
        if (root.phase === 'SINGLE') await finish(ok ? 'COMPLETED' : 'FAILED', event.error);
        else if (root.phase === 'DEBIT') {
          if (!ok) await finish('FAILED', event.error);
          else {
            root.phase = 'CREDIT';
            await manager.save(root);
            await this.command(
              manager,
              root,
              'CREDIT',
              root.recipient,
              (-BigInt(root.amount)).toString(),
            );
          }
        } else if (root.phase === 'CREDIT') {
          if (ok) await finish('COMPLETED');
          else {
            root.phase = 'REFUND';
            root.error = event.error;
            await manager.save(root);
            await this.command(
              manager,
              root,
              'REFUND',
              root.userId,
              (-BigInt(root.amount)).toString(),
            );
          }
        } else if (root.phase === 'REFUND') {
          if (ok) await finish('FAILED', `${root.error}; списание компенсировано`);
          else throw new Error('Не удалось выполнить компенсацию: ' + event.error);
        }
      }),
    );
  }
  async enableEvents(): Promise<void> {
    const bus = new Bus();
    await bus.connect('transaction', 'BalanceChanged', (e) => this.onChanged(e));
    startOutbox(this.db, bus, this.serial);
  }
}

export function transactionController(service: Transactions) {
  @ApiTags('Transaction операции и Saga')
  @Controller()
  class TransactionController {
    @Get('health') health() {
      return {
        service: 'transaction',
        lab,
        mode: testMode ? 'TEST' : 'PostgreSQL Kafka',
        ok: true,
      };
    }
    @ApiBearerAuth()
    @Post()
    create(@Body() dto: TransactionDto, @Headers('authorization') authorization: string) {
      if (!authorization?.startsWith('Bearer '))
        throw new UnauthorizedException('Нужен access-токен');
      const user = verifyToken(authorization.slice(7), 'access');
      if (user.userId !== dto.userId)
        throw new ForbiddenException('Можно управлять только своим счётом');
      return service.create(dto);
    }
    @Get() async list(@Query() q: Record<string, string>) {
      const take = Number(q.take || 20),
        skip = Number(q.skip || 0);
      if (!Number.isInteger(take) || take < 1 || take > 100 || !Number.isInteger(skip) || skip < 0)
        throw new BadRequestException('take 1..100, skip от 0');
      const where: FindOptionsWhere<Operation> = {};
      for (const key of ['userId', 'status', 'transactionType'] as const)
        if (q[key]) where[key] = q[key];
      if (q.type) where.transactionType = q.type;
      for (const [query, column] of [
        ['ids', 'id'],
        ['userIds', 'userId'],
        ['amounts', 'amount'],
      ] as const) {
        const values = filterValues(q[query] || q[query + '[]']);
        if (values.length) where[column] = In(values);
      }
      const [items, total] = await service.db
        .getRepository(Operation)
        .findAndCount({ where, take, skip, order: { createdAt: 'DESC' } });
      return { items, total };
    }
    @Get(':id') async one(@Param('id') id: string) {
      const row = await service.db.getRepository(Operation).findOneBy({ id });
      if (!row) throw new NotFoundException('Операция не найдена');
      return row;
    }
  }
  return TransactionController;
}
