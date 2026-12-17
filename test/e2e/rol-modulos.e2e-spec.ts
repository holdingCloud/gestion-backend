import { Modulo } from '@prisma/client';
import {
  authAs,
  createRole,
  createTestApp,
  disconnectHarness,
  resetDb,
  TestApp,
} from '../harness';

describe('RolModulos API (e2e) — autorización por rol', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  beforeEach(() => resetDb());

  afterAll(async () => {
    await t.close();
    await disconnectHarness();
  });

  it('un rol distinto de SUPER_ADMIN recibe 403 al asignar módulos', async () => {
    const auth = await authAs(t, { role: 'VENDEDOR' });
    const target = await createRole({ type: 'BODEGA' });

    await t
      .http()
      .put(`/api/rol-modulos/${target.id}`)
      .set(auth.header)
      .send({ modulos: [Modulo.INVENTARIO] })
      .expect(403);
  });

  it('SUPER_ADMIN puede asignar módulos a un rol', async () => {
    const auth = await authAs(t, { role: 'SUPER_ADMIN' });
    const target = await createRole({ type: 'BODEGA' });

    await t
      .http()
      .put(`/api/rol-modulos/${target.id}`)
      .set(auth.header)
      .send({ modulos: [Modulo.INVENTARIO] })
      .expect(200);
  });
});
