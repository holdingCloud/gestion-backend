import * as bcrypt from 'bcrypt';
import { ContactStatus, Modulo, Prisma, PurchaseStatus } from '@prisma/client';
import { testPrisma } from './db';

/**
 * Factories: crean registros mínimos válidos en la BD de test.
 * Cada una acepta `overrides` para fijar solo lo que importa en el test.
 */

let n = 0;
const next = () => ++n;

export const DEFAULT_PASSWORD = 'Password123!';

export async function createRole(
  opts: { type?: string; modulos?: Modulo[] } = {},
) {
  return testPrisma().roles.create({
    data: {
      type: opts.type ?? `ROL_${next()}`,
      modulos: { create: (opts.modulos ?? []).map((modulo) => ({ modulo })) },
    },
    include: { modulos: true },
  });
}

export async function createUser(
  overrides: Partial<Prisma.UsersUncheckedCreateInput> & {
    password?: string;
  } = {},
) {
  const i = next();
  const rolesId = overrides.rolesId ?? (await createRole()).id;
  return testPrisma().users.create({
    data: {
      fullName: `Usuario Test ${i}`,
      email: `user${i}@test.cl`, // Users.email es VarChar(30)
      imagen: 'default.png',
      ...overrides,
      rolesId,
      password: await bcrypt.hash(overrides.password ?? DEFAULT_PASSWORD, 4),
    },
  });
}

export async function createRegionWithCommune(
  opts: { region?: string; commune?: string } = {},
) {
  const region = await testPrisma().region.create({
    data: { name: opts.region ?? `Región ${next()}` },
  });
  const commune = await testPrisma().commune.create({
    data: { name: opts.commune ?? `Comuna ${next()}`, regionId: region.id },
  });
  return { region, commune };
}

export async function createCompany(
  overrides: Partial<Prisma.CompanyUncheckedCreateInput> = {},
) {
  return testPrisma().company.create({
    data: { name: `Empresa ${next()} SpA`, ...overrides },
  });
}

export async function createProduct(
  overrides: Partial<Prisma.ProductsUncheckedCreateInput> = {},
) {
  const i = next();
  return testPrisma().products.create({
    data: {
      name: `Producto ${i}`,
      description: `Descripción ${i}`,
      quantity: 100,
      img: 'producto.png',
      code: `P-${i}`,
      ...overrides,
    },
  });
}

export async function createClient(
  overrides: Partial<Prisma.ClientsUncheckedCreateInput> = {},
) {
  const i = next();
  return testPrisma().clients.create({
    data: {
      fullname: `Cliente ${i}`,
      phone: `+5691234${String(i).padStart(4, '0')}`.slice(0, 15),
      email: `cliente${i}@test.cl`,
      contactStatus: ContactStatus.NUEVO,
      ...overrides,
    },
  });
}

export async function createPurchase(
  clientsId: number,
  productsId: number,
  overrides: Partial<Prisma.buyByClientUncheckedCreateInput> = {},
) {
  return testPrisma().buyByClient.create({
    data: {
      clientsId,
      productsId,
      quantity: 1,
      unitPrice: 1000,
      purchaseDate: new Date(),
      purchaseStatus: PurchaseStatus.PENDIENTE,
      ...overrides,
    },
  });
}

/** Fecha relativa a hoy, útil para lógica de frecuencias/vencimientos. */
export function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}
