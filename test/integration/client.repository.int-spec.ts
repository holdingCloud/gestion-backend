import { Test } from '@nestjs/testing';
import { ContactStatus } from '@prisma/client';
import { ClientRepository } from 'src/client/client.repository';
import { FrequencyStatus } from 'src/client/enums/frequency-status.enum';
import { PrismaService } from 'src/prisma/prisma.service';
import {
  createClient,
  createCompany,
  createProduct,
  createRegionWithCommune,
  disconnectHarness,
  resetDb,
  testPrisma,
} from '../harness';

describe('ClientRepository (integration)', () => {
  let repo: ClientRepository;
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [ClientRepository, PrismaService],
    }).compile();
    moduleRef.useLogger(false);
    await moduleRef.init();
    repo = moduleRef.get(ClientRepository);
    prisma = moduleRef.get(PrismaService);
  });

  beforeEach(() => resetDb());

  afterAll(async () => {
    await prisma.$disconnect();
    await disconnectHarness();
  });

  describe('create', () => {
    it('crea cliente y dirección PRINCIPAL en una sola transacción', async () => {
      const { commune } = await createRegionWithCommune();

      const client = await repo.create({
        fullname: 'Ferretería Los Andes',
        phone: '+56912345678',
        direccionPrincipal: {
          calle: 'Av. Providencia',
          numero: '1234',
          communeId: commune.id,
        },
      });

      expect(client).toMatchObject({
        fullname: 'Ferretería Los Andes',
        available: true,
        contactStatus: ContactStatus.NUEVO,
        direccion: {
          tipo: 'PRINCIPAL',
          calle: 'Av. Providencia',
          commune: { id: commune.id },
        },
      });
    });

    it('hace rollback de la dirección si falla la creación del cliente', async () => {
      await expect(
        repo.create({
          phone: 'x'.repeat(16), // Clients.phone es VarChar(15) → falla el INSERT del cliente
          direccionPrincipal: { calle: 'Calle huérfana' },
        }),
      ).rejects.toThrow();

      expect(await testPrisma().direcciones.count()).toBe(0);
      expect(await testPrisma().clients.count()).toBe(0);
    });
  });

  describe('findAll', () => {
    it('excluye clientes dados de baja (soft delete)', async () => {
      const activo = await createClient();
      const baja = await createClient();
      await repo.remove(baja.id);

      const { clients, total } = await repo.findAll(1, 10);

      expect(total).toBe(1);
      expect(clients.map((c) => c.id)).toEqual([activo.id]);
      expect(await testPrisma().clients.count()).toBe(2); // sigue en BD
    });

    it('busca por nombre sin distinguir mayúsculas', async () => {
      await createClient({ fullname: 'Panadería Santa Rosa' });
      await createClient({ fullname: 'Botillería El Sol' });

      const { clients } = await repo.findAll(1, 10, undefined, 'panaDERÍA');

      expect(clients.map((c) => c.fullname)).toEqual(['Panadería Santa Rosa']);
    });

    it('filtra por región a través de dirección → comuna', async () => {
      const rm = await createRegionWithCommune({
        region: 'Metropolitana',
        commune: 'Ñuñoa',
      });
      const valpo = await createRegionWithCommune({
        region: 'Valparaíso',
        commune: 'Viña del Mar',
      });
      const dirRm = await testPrisma().direcciones.create({
        data: {
          tipo: 'PRINCIPAL',
          calle: 'Irarrázaval',
          communeId: rm.commune.id,
        },
      });
      const dirValpo = await testPrisma().direcciones.create({
        data: {
          tipo: 'PRINCIPAL',
          calle: 'Libertad',
          communeId: valpo.commune.id,
        },
      });
      const enRm = await createClient({ direccionId: dirRm.id });
      await createClient({ direccionId: dirValpo.id });

      const { clients } = await repo.findAll(
        1,
        10,
        undefined,
        undefined,
        undefined,
        rm.region.id,
      );

      expect(clients.map((c) => c.id)).toEqual([enRm.id]);
    });

    it('filtra por empresa y estado de contacto, y pagina', async () => {
      const empresa = await createCompany();
      for (let i = 0; i < 3; i++) {
        await createClient({
          companyId: empresa.id,
          contactStatus: ContactStatus.LLAMAR,
        });
      }
      await createClient({
        companyId: empresa.id,
        contactStatus: ContactStatus.VENCIDO,
      });
      await createClient({ contactStatus: ContactStatus.LLAMAR });

      const page1 = await repo.findAll(
        1,
        2,
        ContactStatus.LLAMAR,
        undefined,
        undefined,
        undefined,
        empresa.id,
      );
      const page2 = await repo.findAll(
        2,
        2,
        ContactStatus.LLAMAR,
        undefined,
        undefined,
        undefined,
        empresa.id,
      );

      expect(page1.total).toBe(3);
      expect(page1.clients).toHaveLength(2);
      expect(page2.clients).toHaveLength(1);
    });
  });

  describe('updateContactStatus', () => {
    it('con lockDays fija contactStatusLockedUntil; sin lockDays lo limpia', async () => {
      const client = await createClient();

      const locked = await repo.updateContactStatus(
        client.id,
        ContactStatus.LLAMAR,
        7,
      );
      const diasLock =
        (locked.contactStatusLockedUntil!.getTime() - Date.now()) / 86_400_000;
      expect(diasLock).toBeGreaterThan(6.9);
      expect(diasLock).toBeLessThanOrEqual(7);

      const unlocked = await repo.updateContactStatus(
        client.id,
        ContactStatus.CONTACTADO,
      );
      expect(unlocked.contactStatusLockedUntil).toBeNull();
    });
  });

  describe('frecuencias', () => {
    it('upsertFrequency mantiene un único registro por (cliente, producto)', async () => {
      const client = await createClient();
      const product = await createProduct();
      const base = {
        avgDaysBetweenPurchases: null,
        lastPurchaseDate: null,
        nextEstimatedDate: null,
      };

      await repo.upsertFrequency(client.id, product.id, {
        ...base,
        purchaseCount: 1,
        actualPurchaseDate: new Date('2026-11-01'),
        status: FrequencyStatus.NUEVO,
      });
      await repo.upsertFrequency(client.id, product.id, {
        ...base,
        purchaseCount: 2,
        avgDaysBetweenPurchases: 30,
        actualPurchaseDate: new Date('2026-12-01'),
        status: FrequencyStatus.EN_PLAZO,
      });

      const rows = await testPrisma().clientProductFrequency.findMany({
        where: { clientsId: client.id },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        purchaseCount: 2,
        avgDaysBetweenPurchases: 30,
        status: 'EN_PLAZO',
      });
    });
  });
});
