import { INestApplication } from '@nestjs/common';
import { Test, TestingModuleBuilder } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from 'src/app.module';
import { configureApp } from 'src/app.setup';
import { PrismaService } from 'src/prisma/prisma.service';

export interface TestApp {
  app: INestApplication;
  /** supertest ya apuntando al servidor HTTP de la app. Las rutas llevan el prefijo /api. */
  http: () => ReturnType<typeof request>;
  prisma: PrismaService;
  close: () => Promise<void>;
}

/**
 * Levanta AppModule completo con la misma configuración que main.ts
 * (prefijo /api, ValidationPipe, interceptores), sin logs.
 *
 * `override` permite reemplazar providers (p. ej. servicios externos):
 *   createTestApp((b) => b.overrideProvider(MailService).useValue(fakeMail))
 */
export async function createTestApp(
  override?: (builder: TestingModuleBuilder) => TestingModuleBuilder,
): Promise<TestApp> {
  let builder = Test.createTestingModule({ imports: [AppModule] });
  if (override) builder = override(builder);

  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app);
  await app.init();

  return {
    app,
    http: () => request(app.getHttpServer()),
    prisma: app.get(PrismaService),
    close: () => app.close(),
  };
}
