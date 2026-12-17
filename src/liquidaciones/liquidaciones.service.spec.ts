import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ContratosRepository } from 'src/contratos/contratos.repository';
import { LiquidacionesRepository } from './liquidaciones.repository';
import { LiquidacionesService } from './liquidaciones.service';
import {
  CODIGO,
  LEGAL,
  TOPE_GRATIFICACION_MENSUAL,
} from '../../test/harness/normativa';

/**
 * Convención de esta suite:
 *  - `it`         comportamiento actual, verificado.
 *  - `it.failing` discrepancia CONFIRMADA con la normativa: pasa mientras el bug
 *                 exista; al corregirlo, Jest avisa y hay que pasarlo a `it`.
 *  - `it.todo`    regla legal que el cálculo aún no contempla.
 */

const TIPOS_ITEM = [
  { id: 1, nombre: 'Sueldo Base', tipo: 'HABER' },
  { id: 2, nombre: 'Cotización AFP', tipo: 'DESCUENTO' },
  { id: 3, nombre: 'Salud', tipo: 'DESCUENTO' },
  { id: 4, nombre: 'Seguro Cesantía AFC', tipo: 'DESCUENTO' },
];

function contrato(overrides: Record<string, any> = {}) {
  const { afp = { tasaCotizacion: '0.1144' }, ...rest } = overrides;
  return {
    id: 1,
    employeeId: 7,
    sueldoBase: '600000.00', // Prisma Decimal llega como string/Decimal
    gratificacion: 'ART_50',
    tipoContrato: 'INDEFINIDO',
    employee: { id: 7, fullname: 'Juan Pérez', rut: '12.345.678-5', afp },
    ...rest,
  };
}

describe('LiquidacionesService (unit)', () => {
  let service: LiquidacionesService;
  let repo: Record<string, any>;
  let contratosRepo: Record<string, jest.Mock>;

  /** Ejecuta create() y devuelve el payload que se mandó a repo.create. */
  async function calcular(c = contrato(), anticipos: any[] = []) {
    contratosRepo.findActiveByEmployee.mockResolvedValue(c);
    repo.findAnticiposPendientes.mockResolvedValue(anticipos);
    await service.create({ employeeId: 7, periodo: '2026-11-01' });
    const data = repo.create.mock.calls[0][0];
    return {
      data,
      totalHaberes: data.totalHaberes as number,
      totalDescuentos: data.totalDescuentos as number,
      liquido: data.liquidoAPagar as number,
      items: data.items.create.map((i: any) => ({
        tipoItemId: i.tipoItem.connect.id,
        monto: i.monto as number,
      })),
      monto: (tipoItemId: number) =>
        data.items.create.find((i: any) => i.tipoItem.connect.id === tipoItemId)
          ?.monto as number | undefined,
    };
  }

  beforeEach(async () => {
    repo = {
      create: jest
        .fn()
        .mockImplementation(async (data) => ({ id: 1, ...data })),
      findAnticiposPendientes: jest.fn().mockResolvedValue([]),
      findAllTiposItem: jest.fn().mockResolvedValue(TIPOS_ITEM),
      findOne: jest.fn(),
      updateEstado: jest.fn(),
      // El service accede a repo['prisma'] para marcar anticipos.
      prisma: { anticipos: { update: jest.fn() } },
    };
    contratosRepo = { findActiveByEmployee: jest.fn() };

    const moduleRef = await Test.createTestingModule({
      providers: [
        LiquidacionesService,
        { provide: LiquidacionesRepository, useValue: repo },
        { provide: ContratosRepository, useValue: contratosRepo },
      ],
    }).compile();
    moduleRef.useLogger(false);
    service = moduleRef.get(LiquidacionesService);
  });

  it('400 si el empleado no tiene contrato activo', async () => {
    contratosRepo.findActiveByEmployee.mockResolvedValue(null);
    await expect(
      service.create({ employeeId: 7, periodo: '2026-11-01' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.create).not.toHaveBeenCalled();
  });

  describe('cálculo base (indefinido, Art. 50, AFP 11,44%)', () => {
    // Sueldo 600.000 → gratificación 25% = 150.000 (bajo el tope) → haberes 750.000
    it('calcula haberes, descuentos legales y líquido', async () => {
      const r = await calcular();

      expect(r.totalHaberes).toBe(750_000);
      expect(r.monto(2)).toBeCloseTo(750_000 * 0.1144, 2); // AFP 85.800
      expect(r.monto(3)).toBeCloseTo(750_000 * LEGAL.TASA_SALUD, 2); // 52.500
      expect(r.monto(4)).toBeCloseTo(
        750_000 * LEGAL.TASA_AFC_TRABAJADOR_INDEFINIDO,
        2,
      ); // 4.500
      expect(r.totalDescuentos).toBeCloseTo(142_800, 2);
      expect(r.liquido).toBeCloseTo(607_200, 2);
    });

    it('registra el libro de remuneraciones con la base imponible y el líquido', async () => {
      const r = await calcular();
      expect(r.data.libroRemuneraciones.create).toMatchObject({
        totalImponible: 750_000,
        employee: { connect: { id: 7 } },
      });
      expect(r.data.libroRemuneraciones.create.liquido).toBeCloseTo(607_200, 2);
    });
  });

  describe('gratificación', () => {
    it('Art. 50: se topa en 4,75 IMM anuales / 12', async () => {
      // 25% de 1.000.000 = 250.000 > tope mensual (197.916,67 con IMM del código)
      const r = await calcular(contrato({ sueldoBase: '1000000' }));
      expect(r.totalHaberes).toBeCloseTo(
        1_000_000 + TOPE_GRATIFICACION_MENSUAL,
        2,
      );
    });

    it('Art. 50: justo en el umbral del tope no se recorta', async () => {
      const sueldoUmbral =
        TOPE_GRATIFICACION_MENSUAL / LEGAL.GRATIFICACION_ART50_PORCENTAJE;
      const r = await calcular(contrato({ sueldoBase: String(sueldoUmbral) }));
      expect(r.totalHaberes).toBeCloseTo(sueldoUmbral * 1.25, 2);
    });

    it('Art. 47: no se paga gratificación mensual', async () => {
      const r = await calcular(contrato({ gratificacion: 'ART_47' }));
      expect(r.totalHaberes).toBe(600_000);
    });
  });

  describe('descuentos según contrato y previsión', () => {
    it('plazo fijo: el trabajador no paga AFC y no se crea el ítem', async () => {
      const r = await calcular(contrato({ tipoContrato: 'PLAZO_FIJO' }));
      expect(r.monto(4)).toBeUndefined();
      expect(r.totalDescuentos).toBeCloseTo(750_000 * (0.1144 + 0.07), 2);
    });

    it(`sin AFP asignada usa ${CODIGO.TASA_AFP_POR_DEFECTO * 100}% por defecto`, async () => {
      const r = await calcular(contrato({ afp: null }));
      expect(r.monto(2)).toBeCloseTo(750_000 * CODIGO.TASA_AFP_POR_DEFECTO, 2);
    });

    it('solo registra ítems cuyos tipos existen en el catálogo', async () => {
      repo.findAllTiposItem.mockResolvedValue([TIPOS_ITEM[0]]);
      const r = await calcular();
      expect(r.items).toEqual([{ tipoItemId: 1, monto: 600_000 }]);
      // ...pero los totales igual incluyen todos los descuentos
      expect(r.totalDescuentos).toBeCloseTo(142_800, 2);
    });
  });

  describe('anticipos', () => {
    const anticipos = [
      { id: 21, monto: '50000.00' },
      { id: 22, monto: '30000.00' },
    ];

    it('se descuentan del líquido y se marcan como descontados', async () => {
      const r = await calcular(contrato(), anticipos);

      expect(r.totalDescuentos).toBeCloseTo(142_800 + 80_000, 2);
      expect(r.liquido).toBeCloseTo(607_200 - 80_000, 2);
      expect(repo.prisma.anticipos.update).toHaveBeenCalledTimes(2);
      expect(repo.prisma.anticipos.update).toHaveBeenCalledWith({
        where: { id: 21 },
        data: { descontado: true },
      });
    });

    it('busca anticipos del periodo solicitado', async () => {
      await calcular();
      expect(repo.findAnticiposPendientes).toHaveBeenCalledWith(
        7,
        '2026-11-01',
      );
    });
  });

  describe('findOne / updateEstado', () => {
    it('404 si la liquidación no existe', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.findOne(5)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(
        service.updateEstado(5, { estado: 'EMITIDA' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(repo.updateEstado).not.toHaveBeenCalled();
    });

    it('updateEstado cambia el estado de una liquidación existente', async () => {
      repo.findOne.mockResolvedValue({ id: 5, estado: 'BORRADOR' });
      repo.updateEstado.mockResolvedValue({ id: 5, estado: 'EMITIDA' });
      await expect(
        service.updateEstado(5, { estado: 'EMITIDA' }),
      ).resolves.toMatchObject({ estado: 'EMITIDA' });
      expect(repo.updateEstado).toHaveBeenCalledWith(5, 'EMITIDA');
    });
  });

  describe('consultas y catálogo', () => {
    beforeEach(() => {
      repo.findAll = jest.fn().mockResolvedValue([{ id: 1 }]);
      repo.findLibroPorPeriodo = jest.fn().mockResolvedValue([{ id: 2 }]);
      repo.createTipoItem = jest.fn().mockResolvedValue({ id: 3 });
    });

    it('delegan en el repository', async () => {
      await expect(service.findAll(7)).resolves.toEqual([{ id: 1 }]);
      expect(repo.findAll).toHaveBeenCalledWith(7);
      await expect(service.getLibroPorPeriodo('2026-11-01')).resolves.toEqual([
        { id: 2 },
      ]);
      expect(repo.findLibroPorPeriodo).toHaveBeenCalledWith('2026-11-01');
      const dto = { nombre: 'Bono', tipo: 'HABER' as const };
      await expect(service.createTipoItem(dto)).resolves.toEqual({ id: 3 });
      await expect(service.findAllTiposItem()).resolves.toEqual(TIPOS_ITEM);
    });

    it('propagan errores inesperados del repository', async () => {
      const boom = new Error('db caída');
      repo.findAll.mockRejectedValue(boom);
      repo.findLibroPorPeriodo.mockRejectedValue(boom);
      repo.createTipoItem.mockRejectedValue(boom);
      repo.findAllTiposItem.mockRejectedValue(boom);
      repo.findOne.mockRejectedValue(boom);
      repo.findAnticiposPendientes.mockRejectedValue(boom);
      contratosRepo.findActiveByEmployee.mockResolvedValue(contrato());

      await expect(service.findAll()).rejects.toBe(boom);
      await expect(service.getLibroPorPeriodo('2026-11-01')).rejects.toBe(boom);
      await expect(
        service.createTipoItem({ nombre: 'x', tipo: 'HABER' }),
      ).rejects.toBe(boom);
      await expect(service.findAllTiposItem()).rejects.toBe(boom);
      await expect(service.findOne(1)).rejects.toBe(boom);
      await expect(service.updateEstado(1, { estado: 'PAGADA' })).rejects.toBe(
        boom,
      );
      await expect(
        service.create({ employeeId: 7, periodo: '2026-11-01' }),
      ).rejects.toBe(boom);
    });
  });

  describe('discrepancias con la normativa (it.failing = bug confirmado)', () => {
    it.failing(
      'los ítems de HABER suman el total de haberes (la gratificación no se registra como ítem)',
      async () => {
        const r = await calcular();
        const haberes = r.items
          .filter(
            (i) =>
              TIPOS_ITEM.find((t) => t.id === i.tipoItemId)?.tipo === 'HABER',
          )
          .reduce((acc, i) => acc + i.monto, 0);
        expect(haberes).toBe(r.totalHaberes);
      },
    );

    it.failing(
      'los montos se expresan en pesos enteros (CLP no tiene decimales)',
      async () => {
        const r = await calcular(contrato({ sueldoBase: '612345' }));
        for (const monto of [
          r.totalHaberes,
          r.totalDescuentos,
          r.liquido,
          ...r.items.map((i) => i.monto),
        ]) {
          expect(Number.isInteger(monto)).toBe(true);
        }
      },
    );

    it.failing(
      'aplica el tope imponible (en UF) a AFP, salud y AFC en sueldos altos',
      async () => {
        // Con 20 millones cualquier tope imponible vigente (~90 UF) queda muy por debajo.
        const r = await calcular(
          contrato({ sueldoBase: '20000000', gratificacion: 'ART_47' }),
        );
        expect(r.monto(2)!).toBeLessThan(20_000_000 * 0.1144);
      },
    );
  });

  describe('pendientes legales', () => {
    it.todo(
      'retiene el Impuesto Único de Segunda Categoría según tramos en UTM',
    );
    it.todo('ISAPRE: descuenta el plan pactado cuando supera el 7%');
    it.todo(
      'IMM, UF y UTM vienen de configuración/BD (hoy IMM fijo en $500.000, valor 2024)',
    );
    it.todo(
      'crear la liquidación y marcar anticipos ocurre en una sola transacción',
    );
    it.todo(
      'liquidación duplicada para el mismo empleado y periodo responde 409',
    );
  });
});
