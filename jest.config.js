/**
 * Harness de tests — 3 proyectos:
 *
 *  unit         src/**\/*.spec.ts y test/harness/**\/*.spec.ts
 *               Sin BD ni Redis: dependencias mockeadas. Rápidos, corren siempre.
 *
 *  integration  test/integration/**\/*.int-spec.ts
 *               Repositories contra Postgres real (docker-compose.test.yml).
 *
 *  e2e          test/e2e/**\/*.e2e-spec.ts
 *               AppModule completo + supertest contra Postgres y Redis reales.
 *
 * integration y e2e comparten BD: se ejecutan con --runInBand (ver scripts).
 */

// Zona horaria fija = la del contenedor de producción (node:20-slim, sin TZ → UTC).
// Sin esto, los cálculos con fechas darían distinto en un PC en Chile que en CI.
// Los workers de Jest heredan esta variable.
process.env.TZ = 'UTC';

const base = {
  rootDir: __dirname,
  moduleFileExtensions: ['js', 'json', 'ts'],
  testEnvironment: 'node',
  transform: { '^.+\\.(t|j)s$': 'ts-jest' },
  testTimeout: 30_000,
  moduleNameMapper: { '^src/(.*)$': '<rootDir>/src/$1' },
};

const withInfra = {
  ...base,
  setupFiles: ['<rootDir>/test/harness/env.ts'],
  globalSetup: '<rootDir>/test/harness/global-setup.ts',
};

/** @type {import('jest').Config} */
module.exports = {
  projects: [
    {
      ...base,
      displayName: 'unit',
      testMatch: [
        '<rootDir>/src/**/*.spec.ts',
        '<rootDir>/test/harness/**/*.spec.ts',
      ],
    },
    {
      ...withInfra,
      displayName: 'integration',
      testMatch: ['<rootDir>/test/integration/**/*.int-spec.ts'],
    },
    {
      ...withInfra,
      displayName: 'e2e',
      testMatch: ['<rootDir>/test/e2e/**/*.e2e-spec.ts'],
    },
  ],
  testTimeout: 30_000,
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/main.ts',
    '!src/**/*.spec.ts',
    '!src/**/*.module.ts',
    '!src/**/dto/**',
    '!src/**/entities/**',
    '!src/docs/**',
  ],
  coverageDirectory: '<rootDir>/coverage',
  // Umbrales "ratchet": solo se suben, nunca se bajan. Aplican a `npm run test:cov` (los 3 proyectos juntos).
  // Las funciones van más abajo porque hay muchos métodos de módulos aún sin tests.
  coverageThreshold: {
    // Meta del plan: 40% global. Base real al crear el CI (sin los 2 módulos de abajo,
    // que Jest excluye del global): 39% líneas. Subir a medida que se agreguen tests.
    global: { lines: 38, statements: 40, branches: 40, functions: 25 },
    // Módulos de cálculo legal: exigencia alta.
    './src/liquidaciones/liquidaciones.service.ts': {
      lines: 80,
      statements: 80,
      branches: 80,
      functions: 80,
    },
    './src/finiquitos/finiquitos.service.ts': {
      lines: 80,
      statements: 80,
      branches: 80,
      functions: 80,
    },
  },
};
