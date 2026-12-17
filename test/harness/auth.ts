import { Modulo } from '@prisma/client';
import { TestApp } from './app';
import { createRole, createUser, DEFAULT_PASSWORD } from './factories';

export interface AuthContext {
  userId: number;
  roleId: number;
  token: string;
  /** Header listo para `.set(auth.header)` */
  header: { Authorization: string };
}

/**
 * Crea un rol (con sus módulos) y un usuario, y hace login por HTTP real
 * contra /api/auth/login. Así se ejercita el flujo completo: bcrypt, JWT y
 * la sesión activa guardada en Redis que valida JwtStrategy.
 */
export async function authAs(
  t: TestApp,
  opts: { role?: string; modulos?: Modulo[] } = {},
): Promise<AuthContext> {
  const role = await createRole({ type: opts.role, modulos: opts.modulos });
  const user = await createUser({ rolesId: role.id });

  const res = await t
    .http()
    .post('/api/auth/login')
    .send({ email: user.email, password: DEFAULT_PASSWORD })
    .expect(201);

  const token: string = res.body.accessToken;
  return {
    userId: user.id,
    roleId: role.id,
    token,
    header: { Authorization: `Bearer ${token}` },
  };
}
