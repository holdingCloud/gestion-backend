import { ContactStatus, Modulo } from '@prisma/client';
import {
  authAs,
  AuthContext,
  createClient,
  createProduct,
  createTestApp,
  disconnectHarness,
  resetDb,
  testPrisma,
  TestApp,
} from '../harness';

describe('Clients API (e2e)', () => {
  let t: TestApp;
  let auth: AuthContext;

  beforeAll(async () => {
    t = await createTestApp();
  });

  beforeEach(async () => {
    await resetDb();
    auth = await authAs(t, { role: 'VENDEDOR', modulos: [Modulo.CLIENTES] });
  });

  afterAll(async () => {
    await t.close();
    await disconnectHarness();
  });

  describe('autenticación', () => {
    it('401 sin token', async () => {
      await t.http().get('/api/clients').expect(401);
    });
  });

  describe('POST /api/clients', () => {
    it('201 crea el cliente con estado NUEVO', async () => {
      const res = await t
        .http()
        .post('/api/clients')
        .set(auth.header)
        .send({
          fullname: 'Almacén Doña Juanita',
          phone: '+56987654321',
          email: 'juanita@test.cl',
        })
        .expect(201);

      expect(res.body).toMatchObject({
        id: expect.any(Number),
        fullname: 'Almacén Doña Juanita',
        contactStatus: ContactStatus.NUEVO,
        available: true,
      });
    });

    it('nombre y email vacíos se guardan como null', async () => {
      const res = await t
        .http()
        .post('/api/clients')
        .set(auth.header)
        .send({ fullname: '  ', email: '', phone: '+56900000000' })
        .expect(201);

      expect(res.body).toMatchObject({ fullname: null, email: null });
    });

    it.each([
      ['sin teléfono', { fullname: 'Sin fono' }],
      ['email inválido', { phone: '+56911111111', email: 'no-es-email' }],
      ['campo no permitido', { phone: '+56911111111', rut: '12.345.678-5' }],
      [
        'dirección sin calle',
        { phone: '+56911111111', direccionPrincipal: { numero: '12' } },
      ],
    ])('400 %s', async (_caso, body) => {
      await t
        .http()
        .post('/api/clients')
        .set(auth.header)
        .send(body)
        .expect(400);
    });
  });

  describe('GET /api/clients/:id', () => {
    it('404 si no existe', async () => {
      const res = await t
        .http()
        .get('/api/clients/999999')
        .set(auth.header)
        .expect(404);
      expect(res.body.message).toContain('999999');
    });

    it('400 si el id no es numérico', async () => {
      await t.http().get('/api/clients/abc').set(auth.header).expect(400);
    });
  });

  describe('GET /api/clients', () => {
    it('pagina y respeta el límite máximo', async () => {
      for (let i = 0; i < 3; i++) await createClient();

      const res = await t
        .http()
        .get('/api/clients?page=1&limit=2')
        .set(auth.header)
        .expect(200);
      expect(res.body).toMatchObject({
        total: 3,
        page: 1,
        limit: 2,
        totalPages: 2,
      });
      expect(res.body.data).toHaveLength(2);

      await t.http().get('/api/clients?limit=101').set(auth.header).expect(400);
    });
  });

  describe('DELETE /api/clients/:id', () => {
    it('hace soft delete: deja de listarse pero sigue en BD', async () => {
      const client = await createClient();

      await t
        .http()
        .delete(`/api/clients/${client.id}`)
        .set(auth.header)
        .expect(200);

      const res = await t
        .http()
        .get('/api/clients')
        .set(auth.header)
        .expect(200);
      expect(res.body.total).toBe(0);
      const enBd = await testPrisma().clients.findUniqueOrThrow({
        where: { id: client.id },
      });
      expect(enBd.available).toBe(false);
    });
  });

  describe('flujo de compra', () => {
    it('registrar → finalizar actualiza frecuencia y pasa el cliente a CONTACTADO', async () => {
      const client = await createClient();
      const product = await createProduct();

      const compra = await t
        .http()
        .post(`/api/clients/${client.id}/purchases`)
        .set(auth.header)
        .send({
          productsId: product.id,
          quantity: 2,
          unitPrice: 4990,
          purchaseDate: '2026-12-01T12:00:00.000Z',
        })
        .expect(201);
      expect(compra.body.purchaseStatus).toBe('PENDIENTE');

      await t
        .http()
        .patch(`/api/clients/${client.id}/purchases/${compra.body.id}/status`)
        .set(auth.header)
        .send({ purchaseStatus: 'FINALIZADO' })
        .expect(200);

      const freq = await t
        .http()
        .get(`/api/clients/${client.id}/frequency`)
        .set(auth.header)
        .expect(200);
      expect(freq.body).toHaveLength(1);
      expect(freq.body[0]).toMatchObject({
        productsId: product.id,
        purchaseCount: 1,
        status: 'NUEVO',
      });

      const actualizado = await testPrisma().clients.findUniqueOrThrow({
        where: { id: client.id },
      });
      expect(actualizado.contactStatus).toBe(ContactStatus.CONTACTADO);
    });

    it('no permite finalizar dos veces la misma compra', async () => {
      const client = await createClient();
      const product = await createProduct();
      const compra = await t
        .http()
        .post(`/api/clients/${client.id}/purchases`)
        .set(auth.header)
        .send({
          productsId: product.id,
          quantity: 1,
          unitPrice: 1000,
          purchaseDate: '2026-12-01T12:00:00.000Z',
        })
        .expect(201);

      const url = `/api/clients/${client.id}/purchases/${compra.body.id}/status`;
      await t
        .http()
        .patch(url)
        .set(auth.header)
        .send({ purchaseStatus: 'FINALIZADO' })
        .expect(200);
      await t
        .http()
        .patch(url)
        .set(auth.header)
        .send({ purchaseStatus: 'FINALIZADO' })
        .expect(404);
    });

    it('rechaza una compra con producto inexistente', async () => {
      const client = await createClient();
      const res = await t
        .http()
        .post(`/api/clients/${client.id}/purchases`)
        .set(auth.header)
        .send({
          productsId: 999999,
          quantity: 1,
          unitPrice: 1000,
          purchaseDate: '2026-12-01T12:00:00.000Z',
        });

      expect(res.status).toBe(400); // P2003 → PrismaExceptionFilter
    });
  });
});
