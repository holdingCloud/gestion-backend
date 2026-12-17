# Tests — gestion-backend

## Comandos

```bash
npm test                 # unit (sin Docker)
npm run test:infra:up    # Postgres + Redis de test (puertos 55432 / 56379, datos en memoria)
npm run test:integration # repositories contra Postgres real
npm run test:e2e         # API completa con supertest
npm run test:all         # todo
npm run test:infra:down
npm run test:db:reset    # recrea el schema de la BD de test
```

`integration` y `e2e` aplican las migraciones solas (`prisma migrate deploy`) y fallan con un mensaje claro si la infraestructura no está arriba.

## Dónde va cada test

| Tipo | Ubicación | Qué usa |
|---|---|---|
| Unit | `src/**/<archivo>.spec.ts` | `Test.createTestingModule` con repository/Redis mockeados |
| Integración | `test/integration/*.int-spec.ts` | Repository + `PrismaService` reales |
| E2E | `test/e2e/*.e2e-spec.ts` | `createTestApp()` + `authAs()` |

## Harness (`test/harness`)

- `createTestApp()` — AppModule con la misma config que `main.ts` (`src/app.setup.ts`). Las rutas llevan `/api`.
- `authAs(t, { role, modulos })` — crea rol + usuario y hace login real; devuelve `header` para `.set(auth.header)`.
- `resetDb()` — TRUNCATE de todas las tablas + FLUSHALL. Llamar en `beforeEach`.
- Factories: `createClient`, `createProduct`, `createCompany`, `createRole`, `createUser`, `createRegionWithCommune`, `createPurchase`.
- `generateRut()`, `formatRut()`, `isValidRut()` — RUT chileno válido (módulo 11).
- `testPrisma()` / `testRedis()` — para preparar datos o verificar el estado en BD.

Seguridad: los helpers se niegan a correr si `DATABASE_URL` no apunta a una BD cuyo nombre termine en `_test`.

## CI (`.github/workflows/ci.yml`)

Corre en cada PR a `develop`, `production` y `main`, y en cada push a `develop` y `production`:

- **quality**: `tsc --noEmit` y ESLint. El lint cubre solo los tests y `app.setup.ts`, porque `src/` todavía tiene cientos de errores. Amplía la lista a medida que se limpien módulos.
- **test**:
  - drift entre `schema.prisma` y las migraciones (`prisma migrate diff --exit-code`);
  - `npm run test:cov` contra Postgres y Redis como services, en los mismos puertos que `docker-compose.test.yml`.
- **docker**: build de la imagen de producción, sin publicarla.

Umbrales de cobertura (`jest.config.js`):
- 100% de líneas en los services de liquidaciones y finiquitos, con umbral exigido de 80%.
- Global de 38% de líneas, que es la base real al crear el CI.

Son umbrales "ratchet": se suben a medida que se agreguen tests y nunca se bajan.

## Normativa (`test/harness/normativa.ts`)

Constantes legales (`LEGAL`: 7% salud, 0,6% AFC, Art. 50, 15 días de feriado, tope de 11 años) y valores que hoy están fijos en el código (`CODIGO`: IMM $500.000). Si cambian en `src/`, actualízalos aquí.

La suite corre con `TZ=UTC` (igual que el contenedor de producción). Ver `jest.config.js`.

## Convención: `it`, `it.failing`, `it.todo`

- `it`: comportamiento actual verificado.
- `it.failing`: bug **confirmado**. Pasa mientras el bug exista. Al corregirlo, el test falla: cámbialo a `it`.
- `it.todo`: regla (legal o técnica) que todavía no está implementada.

## Bugs conocidos documentados con `it.failing`

- `auth.e2e-spec.ts`: login con email inexistente responde 404 (enumeración de usuarios) en vez de 401.
- `liquidaciones.service.spec.ts`:
  - la gratificación no se registra como ítem: los ítems de HABER no suman `totalHaberes`.
  - montos con decimales: CLP no tiene centavos.
  - no aplica tope imponible en UF a AFP/salud/AFC.
- `finiquitos.service.spec.ts`:
  - Art. 163: una fracción de más de 6 meses no se cuenta como año.
  - feriado proporcional contado desde el 1 de enero en vez de desde el aniversario del contrato.

Bug que no se puede reproducir en Jest (se documentó como `it.todo`): con `TZ=America/Santiago` las fechas `YYYY-MM-DD` se corren un día. Un finiquito con término el 1-ene suma 364 días de feriado, y la liquidación del periodo `2026-12-01` toma los anticipos de noviembre.
