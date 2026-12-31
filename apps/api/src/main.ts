import 'reflect-metadata';
import { NestFactory, Reflector } from '@nestjs/core';
import { ValidationPipe, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Logger } from 'nestjs-pino';
import helmet from 'helmet';
import compression from 'compression';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));

  const config = app.get(ConfigService);

  app.use(helmet());
  app.use(compression());
  app.enableCors({
    origin: config.get<string[]>('cors.origins'),
    credentials: true,
  });

  const globalPrefix = config.get<string>('api.globalPrefix') ?? 'api';
  app.setGlobalPrefix(globalPrefix);
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
      stopAtFirstError: false,
    }),
  );
  app.useGlobalInterceptors(new ResponseInterceptor(app.get(Reflector)));
  app.useGlobalFilters(new AllExceptionsFilter());

  app.enableShutdownHooks();

  if (config.get<boolean>('api.docsEnabled')) {
    const docsConfig = new DocumentBuilder()
      .setTitle('Our Intel API')
      .setDescription(
        'Global community intelligence and social network. ' +
          'The world, reported by the people living in it.',
      )
      .setVersion('0.1.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, docsConfig);
    SwaggerModule.setup(`${globalPrefix}/docs`, app, document, {
      jsonDocumentUrl: `${globalPrefix}/docs-json`,
    });
  }

  const port = config.get<number>('api.port') ?? 3001;
  const host = config.get<string>('api.host') ?? '0.0.0.0';
  await app.listen(port, host);
}

void bootstrap();
