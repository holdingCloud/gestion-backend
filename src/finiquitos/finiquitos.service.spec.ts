import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CausalFiniquito } from '@prisma/client';
import { FiniquitosRepository } from './finiquitos.repository';
import { FiniquitosService } from './finiquitos.service';
import { LEGAL } from '../../test/harness/normativa';

/**
 * Convención: `it` = comportamiento actual; `it.failing` = discrepancia
 * confirmada con el Código del Trabajo; `it.todo` = regla aún no contemplada.
 *
 * Sueldo base de prueba 900.000 → sueldo diario 30.000.
 * La suite corre en TZ=UTC (igual que el contenedor de producción).
 */
const SUELDO = 900_000;
const DIARIO = SUELDO / 30;

describe('FiniquitosService (unit)', () => {
  let service: FiniquitosService;
  let repo: Record<string, jest.Mock>;

  async function calcular(opts: {
    hireDate: string;
    fechaTermino: string;
    causal?: CausalFiniquito;
  }) {
    repo.getEmployee.mockResolvedValue({
      id: 3,
      fullname: 'María González',
      rut: '11.111.111-1',
      hireDate: new Date(opts.hireDate),
    });
    repo.getContratoActivo.mockResolvedValue({
      id: 9,
      sueldoBase: String(SUELDO),
    });
    repo.create.mockClear();

    await service.create({
      employeeId: 3,
      causal: opts.causal ?? 'ART_161',
      fechaTermino: opts.fechaTermino,
    });
    const data = repo.create.mock.calls[0][0];
    return {
      feriado: data.feriadoProporcional as number,
      indemnizacion: data.indemnizacion as number,
      total: data.totalFiniquito as number,
      data,
    };
  }

  beforeEach(async () => {
    repo = {
      getEmployee: jest.fn(),
      getContratoActivo: jest.fn(),
      create: jest
        .fn()
        .mockImplementation(async (data) => ({ id: 1, ...data })),
      findOne: jest.fn(),
      updateEstado: jest.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        FiniquitosService,
        { provide: FiniquitosRepository, useValue: repo },
      ],
    }).compile();
    moduleRef.useLogger(false);
    service = moduleRef.get(FiniquitosService);
  });

  describe('consultas y estado', () => {
    it('findAll delega en el repository', async () => {
      repo.findAll = jest.fn().mockResolvedValue([{ id: 1 }]);
      await expect(service.findAll(3)).resolves.toEqual([{ id: 1 }]);
      expect(repo.findAll).toHaveBeenCalledWith(3);
    });

    it('findOne y updateEstado responden 404 si no existe', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.findOne(8)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(
        service.updateEstado(8, { estado: 'FIRMADO' } as any),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(repo.updateEstado).not.toHaveBeenCalled();
    });

    it('updateEstado cambia el estado de un finiquito existente', async () => {
      repo.findOne.mockResolvedValue({ id: 8 });
      repo.updateEstado.mockResolvedValue({ id: 8, estado: 'FIRMADO' });
      await service.updateEstado(8, { estado: 'FIRMADO' } as any);
      expect(repo.updateEstado).toHaveBeenCalledWith(8, 'FIRMADO');
    });

    it('propaga errores inesperados del repository', async () => {
      const boom = new Error('db caída');
      repo.findOne.mockRejectedValue(boom);
      repo.getEmployee.mockRejectedValue(boom);
      await expect(service.findOne(1)).rejects.toBe(boom);
      await expect(
        service.updateEstado(1, { estado: 'FIRMADO' } as any),
      ).rejects.toBe(boom);
      await expect(
        service.create({
          employeeId: 3,
          causal: 'ART_161',
          fechaTermino: '2026-06-30',
        }),
      ).rejects.toBe(boom);
    });
  });

  describe('validaciones', () => {
    it('404 si el empleado no existe', async () => {
      repo.getEmployee.mockResolvedValue(null);
      await expect(
        service.create({
          employeeId: 3,
          causal: 'ART_161',
          fechaTermino: '2026-06-30',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('400 si no tiene contrato activo', async () => {
      repo.getEmployee.mockResolvedValue({
        id: 3,
        hireDate: new Date('2020-01-01'),
      });
      repo.getContratoActivo.mockResolvedValue(null);
      await expect(
        service.create({
          employeeId: 3,
          causal: 'ART_161',
          fechaTermino: '2026-06-30',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(repo.create).not.toHaveBeenCalled();
    });
  });

  describe('feriado proporcional (cálculo actual: días desde el 1 de enero)', () => {
    it('181 días del año × 15/365 × sueldo diario', async () => {
      const r = await calcular({
        hireDate: '2015-03-01',
        fechaTermino: '2026-07-01',
      });
      expect(r.feriado).toBe(Math.round((181 / 365) * 15 * DIARIO)); // 223.151
    });

    it('termino el 1 de enero → feriado 0', async () => {
      const r = await calcular({
        hireDate: '2015-03-01',
        fechaTermino: '2026-01-01',
      });
      expect(r.feriado).toBe(0);
    });
  });

  describe('indemnización por años de servicio', () => {
    it('Art. 161: un sueldo por año completo de servicio', async () => {
      const r = await calcular({
        hireDate: '2020-01-01',
        fechaTermino: '2026-01-01',
      });
      expect(r.indemnizacion).toBe(6 * SUELDO);
      expect(r.total).toBe(r.feriado + r.indemnizacion);
    });

    it(`Art. 161: tope de ${LEGAL.INDEMNIZACION_TOPE_ANOS} años`, async () => {
      const r = await calcular({
        hireDate: '2000-01-01',
        fechaTermino: '2026-01-01',
      });
      expect(r.indemnizacion).toBe(LEGAL.INDEMNIZACION_TOPE_ANOS * SUELDO);
    });

    it('Art. 161: con menos de un año de servicio no hay indemnización', async () => {
      const r = await calcular({
        hireDate: '2025-02-01',
        fechaTermino: '2026-01-01',
      });
      expect(r.indemnizacion).toBe(0);
    });

    it.each<CausalFiniquito>([
      'ART_159_1',
      'ART_159_2',
      'ART_159_4',
      'ART_160',
    ])('%s: no corresponde indemnización', async (causal) => {
      const r = await calcular({
        hireDate: '2015-01-01',
        fechaTermino: '2026-01-01',
        causal,
      });
      expect(r.indemnizacion).toBe(0);
    });
  });

  describe('discrepancias con la normativa (it.failing = bug confirmado)', () => {
    it.failing(
      'Art. 163: una fracción superior a 6 meses cuenta como año completo',
      async () => {
        // 3 años y 8 meses → 4 años
        const r = await calcular({
          hireDate: '2022-06-01',
          fechaTermino: '2026-01-31',
        });
        expect(r.indemnizacion).toBe(4 * SUELDO);
      },
    );

    it.failing(
      'Art. 67/73: el feriado proporcional se cuenta desde el último aniversario del contrato, no desde el 1 de enero',
      async () => {
        // Contratada el 1-jul: entre 1-jul-2025 y 31-ene-2026 hay 7 meses → 7 × 1,25 = 8,75 días hábiles.
        // El cálculo actual solo considera enero (30 días → ~1,2 días).
        const r = await calcular({
          hireDate: '2020-07-01',
          fechaTermino: '2026-01-31',
        });
        const minimoLegal =
          ((7 * LEGAL.FERIADO_DIAS_HABILES_ANUALES) / 12) * DIARIO;
        expect(r.feriado).toBeGreaterThanOrEqual(minimoLegal);
      },
    );

    // Zona horaria: con TZ=America/Santiago, un término el 2026-01-01 da 364 días de
    // feriado en vez de 0 (new Date('YYYY-MM-DD') es UTC; new Date(año, 0, 1) es local).
    // No se puede reproducir aquí: Jest aísla process.env por test y cambiar TZ no tiene efecto.
    // Producción corre en UTC (Docker sin TZ), pero `start:dev` en un PC en Chile no.
    it.todo('el resultado no depende de la zona horaria del servidor');
  });

  describe('pendientes legales', () => {
    it.todo('Art. 172: la base de la indemnización se topa en 90 UF mensuales');
    it.todo(
      'Art. 162: indemnización sustitutiva del aviso previo si el 161 se comunica con menos de 30 días',
    );
    it.todo(
      'feriado: suma saldos de periodos anteriores y descuenta días ya tomados (SolicitudesVacaciones)',
    );
    it.todo(
      'feriado: los días hábiles se convierten a corridos (sábados, domingos y festivos) antes de valorizar',
    );
    it.todo('Art. 68: suma días de feriado progresivo');
  });
});
