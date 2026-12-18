import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity('users')
export class User {
  @PrimaryColumn('varchar') userId: string;
  @Column('varchar') login: string;
  @Column('varchar') phone: string;
  @Column('varchar') firstName: string;
  @Column('varchar') lastName: string;
  @Column('varchar') middleName: string;
  @Column('varchar') email: string;
  @Column('varchar') passwordHash: string;
  @Column('varchar') passwordSalt: string;
  // Деньги храним строкой целых копеек, считаем через BigInt.
  @Column('varchar') balance: string;
  @Column('boolean') isDeleted: boolean;
}

@Entity('transactions')
export class Operation {
  @PrimaryColumn('varchar') id: string;
  @Column('varchar') userId: string;
  @Column('varchar') amount: string;
  @Column('varchar') transactionType: string;
  @Column('varchar') recipient: string;
  @Column('varchar') parentId: string;
  @Column('varchar') status: string;
  @Column('varchar') phase: string;
  @Column('text') error: string;
  @Column('varchar') createdAt: string;
  @Column('varchar') updatedAt: string;
}

@Entity('outbox')
export class Outbox {
  @PrimaryColumn('varchar') id: string;
  @Column('varchar') topic: string;
  @Column('text') payload: string;
  @Column('boolean') sent: boolean;
}

@Entity('applied_events')
export class AppliedEvent {
  @PrimaryColumn('varchar') id: string;
  @Column('text') result: string;
}
