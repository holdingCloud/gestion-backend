import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ContactStatus, PurchaseStatus } from '@prisma/client';
import { RedisService } from 'src/redis/redis.service';
import { ClientRepository } from './client.repository';
import { ClientService } from './client.service';
import { FrequencyStatus } from './enums/frequency-status.enum';
import { ClientNotFoundException } from './exceptions';

type Mocked<T> = { [K in keyof T]?: jest.Mock };

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (d: number) => new Date(Date.now() - d * DAY);

/** Cliente "crudo" tal como lo devuelve el repository (con include de frecuencias). */
function rawClient(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    fullname: 'Cliente Uno',
    phone: '+56911111111',
    contactStatus: ContactStatus.CONTACTADO,
    contactStatusLockedUntil: null,
    frequency: 30,
    available: true,
    clientProductFrequencies: [],
    ...overrides,
  };
}

describe('ClientService (unit)', () => {
  let service: ClientService;
  let repo: Mocked<ClientRepository>;
  let redis: Mocked<RedisService>;

  beforeEach(async () => {
    repo = {
      findOne: jest.fn(),
      updateContactStatus: jest.fn().mockResolvedValue({}),
      findPurchaseById: jest.fn(),
      updatePurchaseStatus: jest.fn(),
      findFrequencyByClientProduct: jest.fn(),
      upsertFrequency: jest.fn(),
      updateClientFrequency: jest.fn(),
    };
    redis = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn(),
      del: jest.fn(),
      delByPattern: jest.fn(),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        ClientService,
        { provide: ClientRepository, useValue: repo },
        { provide: RedisService, useValue: redis },
      ],
    }).compile();

    service = moduleRef.get(ClientService);
  });

  describe('findOne', () => {
    it('devuelve el cache de Redis sin tocar la BD', async () => {
      redis.get!.mockResolvedValueOnce(
        JSON.stringify({ id: 1, fullname: 'cacheado' }),
      );

      const result = await service.findOne(1);

      expect(result).toEqual({ id: 1, fullname: 'cacheado' });
      expect(repo.findOne).not.toHaveBeenCalled();
    });

    it('lanza ClientNotFoundException si no existe', async () => {
      repo.findOne!.mockResolvedValue(null);
      await expect(service.findOne(99)).rejects.toBeInstanceOf(
        ClientNotFoundException,
      );
    });

    it('guarda en cache la entidad construida', async () => {
      repo.findOne!.mockResolvedValue(rawClient());
      await service.findOne(1);
      expect(redis.set).toHaveBeenCalledWith(
        'client:one:1',
        expect.any(String),
        120,
      );
    });
  });

  describe('recálculo de contactStatus (vía findOne)', () => {
    const withLastPurchase = (
      days: number,
      overrides: Record<string, unknown> = {},
    ) =>
      rawClient({
        clientProductFrequencies: [{ actualPurchaseDate: daysAgo(days) }],
        ...overrides,
      });

    it.each([
      // [días desde última compra, ciclo, estado esperado]
      [31, 30, ContactStatus.VENCIDO],
      [27, 30, ContactStatus.LLAMAR], // faltan 3 días → LLAMAR
      [8, 10, ContactStatus.LLAMAR],
    ])('con %i días y ciclo %i escala a %s', async (days, cycle, expected) => {
      repo.findOne!.mockResolvedValue(
        withLastPurchase(days, { frequency: cycle }),
      );

      const result = await service.findOne(1);

      expect(result.contactStatus).toBe(expected);
      expect(repo.updateContactStatus).toHaveBeenCalledWith(1, expected);
      expect(redis.set).toHaveBeenCalledWith(
        'client:status:refreshed:1',
        '1',
        3600,
      );
    });

    it('no cambia el estado si la compra está dentro del ciclo', async () => {
      repo.findOne!.mockResolvedValue(withLastPurchase(10));
      const result = await service.findOne(1);
      expect(result.contactStatus).toBe(ContactStatus.CONTACTADO);
      expect(repo.updateContactStatus).not.toHaveBeenCalled();
    });

    it('nunca retrocede la urgencia (VENCIDO no baja a LLAMAR)', async () => {
      repo.findOne!.mockResolvedValue(
        withLastPurchase(28, { contactStatus: ContactStatus.VENCIDO }),
      );
      const result = await service.findOne(1);
      expect(result.contactStatus).toBe(ContactStatus.VENCIDO);
      expect(repo.updateContactStatus).not.toHaveBeenCalled();
    });

    it('respeta el lock manual vigente', async () => {
      repo.findOne!.mockResolvedValue(
        withLastPurchase(60, {
          contactStatusLockedUntil: new Date(Date.now() + DAY),
        }),
      );
      const result = await service.findOne(1);
      expect(result.contactStatus).toBe(ContactStatus.CONTACTADO);
      expect(repo.updateContactStatus).not.toHaveBeenCalled();
    });

    it('no recalcula si el throttle de Redis está activo', async () => {
      repo.findOne!.mockResolvedValue(withLastPurchase(60));
      redis.get!.mockImplementation(async (key: string) =>
        key.startsWith('client:status:refreshed:') ? '1' : null,
      );
      await service.findOne(1);
      expect(repo.updateContactStatus).not.toHaveBeenCalled();
    });
  });

  describe('updatePurchaseStatus', () => {
    const pendingPurchase = (overrides: Record<string, unknown> = {}) => ({
      id: 10,
      clientsId: 1,
      productsId: 5,
      purchaseDate: new Date('2026-12-01T12:00:00Z'),
      purchaseStatus: PurchaseStatus.PENDIENTE,
      ...overrides,
    });

    beforeEach(() => {
      repo.findOne!.mockResolvedValue(rawClient());
      repo.updatePurchaseStatus!.mockImplementation(
        async (id, purchaseStatus) => ({
          ...pendingPurchase(),
          id,
          purchaseStatus,
        }),
      );
    });

    it('rechaza una compra de otro cliente', async () => {
      repo.findPurchaseById!.mockResolvedValue(
        pendingPurchase({ clientsId: 2 }),
      );
      await expect(
        service.updatePurchaseStatus(1, 10, {
          purchaseStatus: PurchaseStatus.FINALIZADO,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rechaza cambiar una compra que ya no está PENDIENTE', async () => {
      repo.findPurchaseById!.mockResolvedValue(
        pendingPurchase({ purchaseStatus: PurchaseStatus.FINALIZADO }),
      );
      await expect(
        service.updatePurchaseStatus(1, 10, {
          purchaseStatus: PurchaseStatus.ANULADO,
        }),
      ).rejects.toThrow('ya fue FINALIZADO');
      expect(repo.updatePurchaseStatus).not.toHaveBeenCalled();
    });

    it('primera compra FINALIZADA: frecuencia NUEVO, sin promedio, cliente CONTACTADO', async () => {
      repo.findPurchaseById!.mockResolvedValue(pendingPurchase());
      repo.findFrequencyByClientProduct!.mockResolvedValue(null);

      await service.updatePurchaseStatus(1, 10, {
        purchaseStatus: PurchaseStatus.FINALIZADO,
      });

      expect(repo.upsertFrequency).toHaveBeenCalledWith(1, 5, {
        purchaseCount: 1,
        avgDaysBetweenPurchases: null,
        lastPurchaseDate: null,
        actualPurchaseDate: new Date('2026-12-01T12:00:00Z'),
        nextEstimatedDate: null,
        status: FrequencyStatus.NUEVO,
      });
      expect(repo.updateClientFrequency).not.toHaveBeenCalled();
      expect(repo.updateContactStatus).toHaveBeenCalledWith(
        1,
        ContactStatus.CONTACTADO,
      );
      expect(redis.del).toHaveBeenCalledWith('client:one:1');
      expect(redis.delByPattern).toHaveBeenCalledWith('report:*');
    });

    it('compra siguiente: calcula días entre compras y próxima fecha estimada', async () => {
      repo.findPurchaseById!.mockResolvedValue(pendingPurchase());
      repo.findFrequencyByClientProduct!.mockResolvedValue({
        purchaseCount: 2,
        actualPurchaseDate: new Date('2026-11-11T12:00:00Z'), // 20 días antes
      });

      await service.updatePurchaseStatus(1, 10, {
        purchaseStatus: PurchaseStatus.FINALIZADO,
      });

      expect(repo.upsertFrequency).toHaveBeenCalledWith(1, 5, {
        purchaseCount: 3,
        avgDaysBetweenPurchases: 20,
        lastPurchaseDate: new Date('2026-11-11T12:00:00Z'),
        actualPurchaseDate: new Date('2026-12-01T12:00:00Z'),
        nextEstimatedDate: new Date('2026-12-21T12:00:00Z'),
        status: FrequencyStatus.EN_PLAZO,
      });
      expect(repo.updateClientFrequency).toHaveBeenCalledWith(1, 20);
    });

    it('ANULADO no toca frecuencias ni cache de reportes', async () => {
      repo.findPurchaseById!.mockResolvedValue(pendingPurchase());

      await service.updatePurchaseStatus(1, 10, {
        purchaseStatus: PurchaseStatus.ANULADO,
      });

      expect(repo.upsertFrequency).not.toHaveBeenCalled();
      expect(redis.delByPattern).not.toHaveBeenCalled();
    });
  });
});
