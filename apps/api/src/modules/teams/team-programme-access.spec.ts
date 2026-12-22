import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { type CallHandler, type ExecutionContext, type INestApplication, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type AddressInfo } from 'net';
import { TeamsController } from './teams.controller';
import { TeamsService } from './teams.service';
import { AuditInterceptor } from '@/common/interceptors/audit.interceptor';
import { ResourceAccessGuard } from '@/common/guards/resource-access.guard';

describe('Staff-only team programme projections', () => {
  let app: INestApplication, base: string;
  const service = { findAll: jest.fn(async () => ({ data: [], total: 0, stageCounts: {} })) };
  beforeAll(async () => {
    const module = await Test.createTestingModule({ controllers: [TeamsController], providers: [{ provide: TeamsService, useValue: service }] })
      .overrideInterceptor(AuditInterceptor).useValue({ intercept(_c: ExecutionContext, next: CallHandler) { return next.handle(); } }).compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalGuards({ canActivate(c: ExecutionContext) { const req = c.switchToHttp().getRequest(); req.user = { id: 'synthetic', role: req.headers['x-test-role'] }; return true; } }, new ResourceAccessGuard(new Reflector(), {} as any));
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.listen(0, '127.0.0.1'); base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/teams`;
  });
  beforeEach(() => jest.clearAllMocks());
  afterAll(async () => { await app?.close(); });
  it.each(['super_admin', 'program_manager', 'evaluator', 'viewer'])('allows %s to read programme filtering', async role => {
    const response = await fetch(`${base}?includeProgramme=true&programmeStage=proposal&stageState=approved&publication=unpublished`, { headers: { 'x-test-role': role } });
    expect(response.status).toBe(200); expect(service.findAll).toHaveBeenCalledWith(expect.objectContaining({ includeProgramme: true, programmeStage: 'proposal', stageState: 'approved', publication: 'unpublished' }));
  });
  it.each(['participant', 'mentor', 'organization'])('prevents %s from requesting private stage decisions or cohort counts', async role => {
    for (const query of ['includeProgramme=true', 'programmeStage=proposal', 'stageState=approved', 'publication=unpublished']) {
      const response = await fetch(`${base}?${query}`, { headers: { 'x-test-role': role } }); expect(response.status).toBe(403);
    }
    expect(service.findAll).not.toHaveBeenCalled();
  });
  it('rejects unknown stages and malformed booleans before the service', async () => {
    for (const query of ['programmeStage=invalid', 'includeProgramme=invalid', 'publication=invalid']) {
      expect((await fetch(`${base}?${query}`, { headers: { 'x-test-role': 'super_admin' } })).status).toBe(400);
    }
    expect(service.findAll).not.toHaveBeenCalled();
  });
});
