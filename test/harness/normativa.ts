/**
 * Parámetros normativos chilenos usados por los tests, en un solo lugar.
 *
 * Dos tipos de valores:
 *  - LEGAL: reglas estables del Código del Trabajo / DL 3.500 / Ley 19.728.
 *  - CODIGO: valores que hoy están fijos en el código fuente. Si cambian en src,
 *    hay que cambiarlos aquí. Que existan como constantes es en sí un pendiente
 *    (deberían venir de configuración o BD: IMM, UF, UTM y topes cambian cada año).
 */

export const LEGAL = {
  /** Cotización de salud mínima (FONASA, o mínimo legal ISAPRE). */
  TASA_SALUD: 0.07,
  /** Seguro de cesantía, aporte del trabajador con contrato indefinido. */
  TASA_AFC_TRABAJADOR_INDEFINIDO: 0.006,
  /** Gratificación Art. 50: 25% de lo devengado... */
  GRATIFICACION_ART50_PORCENTAJE: 0.25,
  /** ...con tope anual de 4,75 IMM. */
  GRATIFICACION_ART50_TOPE_IMM_ANUAL: 4.75,
  /** Feriado anual: 15 días hábiles (Art. 67) → 1,25 días hábiles por mes trabajado. */
  FERIADO_DIAS_HABILES_ANUALES: 15,
  /** Indemnización por años de servicio (Art. 163): tope de 11 años... */
  INDEMNIZACION_TOPE_ANOS: 11,
  /** ...y una fracción superior a 6 meses cuenta como año completo. */
  INDEMNIZACION_FRACCION_MESES: 6,
} as const;

export const CODIGO = {
  /** src/liquidaciones/liquidaciones.service.ts — comentario dice "IMM 2024". */
  IMM: 500_000,
  /** Tasa AFP que se usa si el empleado no tiene AFP asignada. */
  TASA_AFP_POR_DEFECTO: 0.1,
} as const;

/** Tope mensual de gratificación Art. 50 con el IMM que usa el código. */
export const TOPE_GRATIFICACION_MENSUAL =
  (LEGAL.GRATIFICACION_ART50_TOPE_IMM_ANUAL * CODIGO.IMM) / 12;
