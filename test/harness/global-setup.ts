import { execSync } from 'child_process';
import * as net from 'net';
import * as path from 'path';
import { assertTestDatabase, loadTestEnv } from './env';

function canConnect(
  host: string,
  port: number,
  timeoutMs = 1500,
): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

/**
 * globalSetup de los proyectos `integration` y `e2e`:
 * verifica que la infraestructura de test esté arriba y aplica migraciones.
 */
export default async function globalSetup(): Promise<void> {
  loadTestEnv();
  assertTestDatabase();

  const db = new URL(process.env.DATABASE_URL!);
  const redisHost = process.env.REDIS_HOST ?? 'localhost';
  const redisPort = Number(process.env.REDIS_PORT ?? 6379);

  const [dbUp, redisUp] = await Promise.all([
    canConnect(db.hostname, Number(db.port || 5432)),
    canConnect(redisHost, redisPort),
  ]);

  if (!dbUp || !redisUp) {
    throw new Error(
      `[harness] Infraestructura de test no disponible (postgres ${db.hostname}:${db.port}=${dbUp ? 'ok' : 'caído'}, ` +
        `redis ${redisHost}:${redisPort}=${redisUp ? 'ok' : 'caído'}). Ejecuta: npm run test:infra:up`,
    );
  }

  execSync('npx prisma migrate deploy', {
    cwd: path.resolve(__dirname, '..', '..'),
    env: process.env,
    stdio: 'pipe',
  });
}
