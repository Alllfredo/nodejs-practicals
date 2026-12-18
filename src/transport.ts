import { randomUUID } from 'node:crypto';
import { EntityManager, DataSource } from 'typeorm';
import { createClient } from 'redis';
import { Kafka, logLevel } from 'kafkajs';
import { testMode, lab } from './config';
import { Outbox } from './entities';

type Handler = (event: Record<string, string>) => Promise<void>;
const localHandlers = new Map<string, Handler[]>();
const localCache = new Map<string, { value: string; expires: number }>();

export class Cache {
  private client?: ReturnType<typeof createClient>;
  hits = 0;
  misses = 0;
  async connect(): Promise<void> {
    if (lab < 2 || testMode) return;
    this.client = createClient({ url: process.env.REDIS_URL || 'redis://localhost:6379' });
    this.client.on('error', (e) => console.error('Redis:', e.message));
    await this.client.connect();
  }
  async get(login: string): Promise<string | null> {
    if (lab < 2) return null;
    if (this.client) return this.client.get(`user:${login}`);
    const item = localCache.get(login);
    if (!item || item.expires < Date.now()) {
      localCache.delete(login);
      return null;
    }
    return item.value;
  }
  async set(login: string, value: string): Promise<void> {
    if (lab < 2) return;
    if (this.client) await this.client.set(`user:${login}`, value, { EX: 300 });
    else localCache.set(login, { value, expires: Date.now() + 300000 });
  }
  async del(login: string): Promise<void> {
    if (this.client) await this.client.del(`user:${login}`);
    else localCache.delete(login);
  }
}

export class Bus {
  private producer?: ReturnType<Kafka['producer']>;
  private consumer?: ReturnType<Kafka['consumer']>;
  async connect(service: string, topic: string, handler: Handler): Promise<void> {
    if (testMode) {
      localHandlers.set(topic, [...(localHandlers.get(topic) || []), handler]);
      return;
    }
    const kafka = new Kafka({
      clientId: service,
      brokers: (process.env.KAFKA_BROKERS || 'localhost:29092').split(','),
      logLevel: logLevel.ERROR,
    });
    const admin = kafka.admin();
    await admin.connect();
    await admin.createTopics({
      waitForLeaders: true,
      topics: ['TransactionSaved', 'BalanceChanged'].map((topic) => ({
        topic,
        numPartitions: 1,
        replicationFactor: 1,
      })),
    });
    await admin.disconnect();
    this.producer = kafka.producer();
    await this.producer.connect();
    this.consumer = kafka.consumer({ groupId: `practical-${service}` });
    await this.consumer.connect();
    await this.consumer.subscribe({ topic, fromBeginning: true });
    await this.consumer.run({
      eachMessage: async ({ message }) => {
        if (message.value) await handler(JSON.parse(message.value.toString()));
      },
    });
  }
  async publish(topic: string, event: Record<string, string>): Promise<void> {
    if (this.producer)
      await this.producer.send({
        topic,
        messages: [{ key: event.transactionId, value: JSON.stringify(event) }],
      });
    else for (const handler of localHandlers.get(topic) || []) await handler(event);
    console.log(`[${testMode ? 'testMode event' : 'Kafka'}] ${topic} ${JSON.stringify(event)}`);
  }
}

// Outbox сохраняется в той же SQL-транзакции, что и изменение данных.
export async function enqueue(
  manager: EntityManager,
  topic: string,
  event: Record<string, string>,
): Promise<void> {
  await manager.save(Outbox, {
    id: randomUUID(),
    topic,
    payload: JSON.stringify(event),
    sent: false,
  });
}
export function startOutbox(
  db: DataSource,
  bus: Bus,
  serial: ReturnType<typeof import('./database').serialQueue>,
): void {
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const rows = await serial(() =>
        db.getRepository(Outbox).find({ where: { sent: false }, take: 30 }),
      );
      for (const row of rows) {
        await bus.publish(row.topic, JSON.parse(row.payload));
        await serial(() => db.getRepository(Outbox).update(row.id, { sent: true }));
      }
    } catch (e) {
      console.error('Outbox повторит отправку:', (e as Error).message);
    } finally {
      running = false;
    }
  }, 150);
}
