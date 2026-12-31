import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { ResponseInterceptor } from '../src/common/interceptors/response.interceptor';

/**
 * Boot-level e2e: verifies global prefix, URI versioning, the response
 * envelope, and the health contract. Dependency checks may report
 * degraded/down when Postgres or Redis are not running — the test asserts
 * the contract, not the dependency state.
 */
describe('API foundation (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useGlobalInterceptors(new ResponseInterceptor(moduleRef.get(Reflector)));
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
  }, 30_000);

  afterAll(async () => {
    await app.close();
  });

  it('GET /api/v1 returns service info inside the standard envelope', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1').expect(200);
    expect(res.body).toHaveProperty('data.service', 'our-intel-api');
    expect(res.body).toHaveProperty('meta');
  });

  it('GET /api/v1/health returns the health contract (unenveloped)', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(res.body).toHaveProperty('service', 'our-intel-api');
    expect(res.body).toHaveProperty('timestamp');
    expect(['ok', 'degraded', 'down']).toContain(res.body.status);
    expect(res.body.checks).toHaveProperty('database');
    expect(res.body.checks).toHaveProperty('redis');
  });

  it('unknown routes return the standard error body', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/does-not-exist').expect(404);
    expect(res.body).toHaveProperty('error.code', 'NOT_FOUND');
  });
});
