import { formatRut, generateRut, isValidRut, rutDv } from './rut';

describe('harness/rut', () => {
  it.each([
    [12345678, '5'],
    [11111111, '1'],
    [76086428, '5'],
    [10000013, 'K'],
  ])('calcula el DV de %i = %s', (cuerpo, dv) => {
    expect(rutDv(cuerpo)).toBe(dv);
  });

  it('formatea con puntos y guion', () => {
    expect(formatRut(12345678)).toBe('12.345.678-5');
    expect(formatRut(1234567)).toBe('1.234.567-4');
  });

  it('valida RUTs con y sin puntos', () => {
    expect(isValidRut('12.345.678-5')).toBe(true);
    expect(isValidRut('12345678-5')).toBe(true);
    expect(isValidRut('12.345.678-K')).toBe(false);
    expect(isValidRut('abc')).toBe(false);
  });

  it('genera RUTs válidos, con formato XX.XXX.XXX-X y distintos entre sí', () => {
    const ruts = Array.from({ length: 200 }, generateRut);
    for (const rut of ruts) {
      expect(rut).toMatch(/^\d{1,2}\.\d{3}\.\d{3}-[\dK]$/);
      expect(isValidRut(rut)).toBe(true);
    }
    expect(new Set(ruts).size).toBe(ruts.length);
  });
});
