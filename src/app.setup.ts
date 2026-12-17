import { INestApplication, ValidationPipe } from '@nestjs/common';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';

/**
 * Configuración global de la app (prefijo, CORS, pipes, interceptores).
 * Se comparte entre `main.ts` y el harness de tests para que los e2e
 * ejerciten exactamente la misma configuración que producción.
 */
export function configureApp(app: INestApplication): INestApplication {
  app.setGlobalPrefix('api/');
  app.enableCors({
    origin: '*',
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    allowedHeaders: 'Content-Type, Accept, Authorization, X-Refresh-Token',
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );

  app.useGlobalInterceptors(new LoggingInterceptor());

  return app;
}
