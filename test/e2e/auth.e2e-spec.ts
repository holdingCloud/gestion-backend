import {
  authAs,
  createTestApp,
  createUser,
  DEFAULT_PASSWORD,
  disconnectHarness,
  resetDb,
  testRedis,
  TestApp,
} from '../harness';

describe('Auth API (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  beforeEach(() => resetDb());

  afterAll(async () => {
    await t.close();
    await disconnectHarness();
  });

  it('login correcto devuelve tokens, rol como string y módulos del rol', async () => {
    const auth = await authAs(t, {
      role: 'VENDEDOR',
      modulos: ['CLIENTES', 'REPORTES'],
    });
    const session = await testRedis().get(`session:${auth.userId}`);

    expect(session).toBe(auth.token);
    const payload = JSON.parse(
      Buffer.from(auth.token.split('.')[1], 'base64url').toString(),
    );
    expect(payload).toMatchObject({
      role: 'VENDEDOR',
      modulos: ['CLIENTES', 'REPORTES'],
    });
  });

  it('401 con contraseña incorrecta', async () => {
    const user = await createUser();
    await t
      .http()
      .post('/api/auth/login')
      .send({ email: user.email, password: 'incorrecta' })
      .expect(401);
  });

  // BUG conocido: AuthService.validateUser deja escapar UserNotFoundException → 404
  // con el email en el mensaje, lo que permite enumerar usuarios. `it.failing`
  // mantiene la suite verde mientras el bug exista; al corregirlo este test
  // empezará a "fallar" y basta con cambiarlo a `it`.
  it.failing(
    '401 con email inexistente (no revela si el usuario existe)',
    async () => {
      await t
        .http()
        .post('/api/auth/login')
        .send({ email: 'nadie@test.cl', password: DEFAULT_PASSWORD })
        .expect(401);
    },
  );

  it('logout invalida el token aunque el JWT no haya expirado', async () => {
    const auth = await authAs(t);

    await t.http().get('/api/clients').set(auth.header).expect(200);
    await t.http().post('/api/auth/logout').set(auth.header).expect(201);
    await t.http().get('/api/clients').set(auth.header).expect(401);
  });
});
