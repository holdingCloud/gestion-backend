import { PrismaClient } from '@prisma/client';
import Redis from 'ioredis';
import { assertTestDatabase } from './env';

let prisma: PrismaClient | undefined;
let redis: Redis | undefined;

/** PrismaClient propio del harness (para factories y aserciones directas en BD). */
export function testPrisma(): PrismaClient {
  assertTestDatabase();
  prisma ??= new PrismaClient({
    datasources: { db: { url: process.env.DATABASE_URL } },
  });
  return prisma;
}

export function testRedis(): Redis {
  redis ??= new Redis({
    host: process.env.REDIS_HOST,
    port: Number(process.env.REDIS_PORT),
    lazyConnect: false,
    maxRetriesPerRequest: 1,
  });
  return redis;
}

/**
 * Deja la BD y Redis vacíos: TRUNCATE de todas las tablas (salvo la de migraciones)
 * reiniciando secuencias, y FLUSHALL de Redis. Llamar en `beforeEach`.
 */
export async function resetDb(): Promise<void> {
  assertTestDatabase();
  const db = testPrisma();

  const tables = await db.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  `;

  if (tables.length > 0) {
    const list = tables.map((t) => `"public"."${t.tablename}"`).join(', ');
    await db.$executeRawUnsafe(
      `TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`,
    );
  }

  await testRedis().flushall();
}

export async function disconnectHarness(): Promise<void> {
  await prisma?.$disconnect();
  redis?.disconnect();
  prisma = undefined;
  redis = undefined;
}
