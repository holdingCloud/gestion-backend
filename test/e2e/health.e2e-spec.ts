import { createTestApp, disconnectHarness, TestApp } from '../harness';

describe('Healthcheck (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
    await disconnectHarness();
  });

  it('GET /api/healthcheck responde ok sin autenticación', async () => {
    const res = await t.http().get('/api/healthcheck').expect(200);
    expect(res.body).toMatchObject({ status: 'ok' });
  });

  it('GET /api/healthcheck/database confirma conexión a Postgres', async () => {
    const res = await t.http().get('/api/healthcheck/database').expect(200);
    expect(res.body).toMatchObject({
      status: 'ok',
      info: { database: { status: 'up' } },
    });
  });
});
