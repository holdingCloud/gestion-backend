/**
 * npm run test:db:reset
 * Borra y recrea el schema de la BD de test aplicando todas las migraciones.
 */
import { execSync } from 'child_process';
import * as path from 'path';
import { assertTestDatabase, loadTestEnv } from './env';

loadTestEnv();
assertTestDatabase();

execSync('npx prisma migrate reset --force --skip-seed', {
  cwd: path.resolve(__dirname, '..', '..'),
  env: process.env,
  stdio: 'inherit',
});
