import * as dotenv from 'dotenv';
import * as path from 'path';

const root = path.resolve(__dirname, '..', '..');

/**
 * Carga .env.test (y .env.test.local si existe) SOBRESCRIBIENDO process.env.
 * Debe ejecutarse antes de importar cualquier módulo de src/, porque
 * src/config/envs.ts hace `import 'dotenv/config'` y leería el .env de desarrollo.
 */
export function loadTestEnv(): void {
  dotenv.config({
    path: path.join(root, '.env.test'),
    override: true,
    quiet: true,
  });
  dotenv.config({
    path: path.join(root, '.env.test.local'),
    override: true,
    quiet: true,
  });
}

/**
 * Red de seguridad: los helpers que truncan tablas o hacen FLUSHALL
 * se niegan a correr si la BD no es claramente una BD de test.
 */
export function assertTestDatabase(url = process.env.DATABASE_URL ?? ''): void {
  const dbName = url.split('?')[0].split('/').pop() ?? '';
  if (!dbName.endsWith('_test')) {
    throw new Error(
      `[harness] DATABASE_URL apunta a "${dbName}". Los tests solo corren contra una BD cuyo nombre termine en "_test".`,
    );
  }
}

// Al usarse como `setupFiles` de Jest, se ejecuta al importarse.
loadTestEnv();
