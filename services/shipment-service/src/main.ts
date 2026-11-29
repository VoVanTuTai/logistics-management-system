import 'dotenv/config';
import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';

import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  const port = Number(process.env.PORT ?? 3002);

  app.enableCors({
    origin: true,
    credentials: true,
  });

  app.enableShutdownHooks();

  await app.listen(port);
}

void bootstrap();
