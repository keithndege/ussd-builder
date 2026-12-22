import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { parseCorsOrigins } from './cors.js';

async function bootstrap() {
  // Same rule as index.js: refuse to start in an unknown mode.
  const env = process.env.USSD_ENV;
  if (env !== 'test' && env !== 'production') {
    throw new Error('USSD_ENV must be set to "test" or "production"');
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.setGlobalPrefix('api');
  app.useBodyParser('json', { limit: '5mb' });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  app.enableCors({ origin: parseCorsOrigins(process.env.CORS_ORIGINS) });

  // The API keeps one fixed port, because the web app's NEXT_PUBLIC_API_URL points at it.
  const port = Number(process.env.PORT ?? 4000);
  try {
    await app.listen(port);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') {
      new Logger('Bootstrap').error(
        `Port ${port} is already used by another program. Pick a free port: change PORT in api/.env ` +
          `and the port in NEXT_PUBLIC_API_URL in web/.env.local to the same number.`,
      );
      process.exit(1);
    }
    throw err;
  }
  new Logger('Bootstrap').log(`USSD builder API on port ${port} (USSD_ENV=${env})`);
}

bootstrap();
