/** Utilidades de RUT chileno para tests (módulo 11). */

export function rutDv(cuerpo: number): string {
  let sum = 0;
  let mul = 2;
  for (const digit of String(cuerpo).split('').reverse()) {
    sum += Number(digit) * mul;
    mul = mul === 7 ? 2 : mul + 1;
  }
  const dv = 11 - (sum % 11);
  if (dv === 11) return '0';
  if (dv === 10) return 'K';
  return String(dv);
}

/** Formatea como XX.XXX.XXX-X */
export function formatRut(cuerpo: number): string {
  const conPuntos = String(cuerpo).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${conPuntos}-${rutDv(cuerpo)}`;
}

export function isValidRut(rut: string): boolean {
  const clean = rut.replace(/\./g, '').toUpperCase();
  const match = /^(\d{1,8})-([\dK])$/.exec(clean);
  if (!match) return false;
  return rutDv(Number(match[1])) === match[2];
}

const RANGE = 16_000_000;
const offset = Math.floor(Math.random() * RANGE);
let seq = 0;
/**
 * RUT válido y único por proceso (persona natural: 10.000.000 – 25.999.999).
 * 7919 es primo y coprimo con RANGE, así que no se repite en RANGE llamadas.
 */
export function generateRut(): string {
  seq += 1;
  const cuerpo = 10_000_000 + ((offset + seq * 7919) % RANGE);
  return formatRut(cuerpo);
}
