import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { AddressInfo } from 'net';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { JwtAuthGuard } from '@/auth/guards/jwt-auth.guard';

const cohortId = '599653e3-5625-4d6b-b700-018259e3bb11';
describe('Staff report access and query validation', () => {
  let app: INestApplication, base: string;
  const service = { summary: jest.fn(async () => ({ sections: [] })), rows: jest.fn(async () => ({ rows: [], total: 0 })), export: jest.fn(async () => ({ buffer: Buffer.from('CSV'), type: 'text/csv', filename: 'participants.csv' })) };
  beforeAll(async () => {
    const module = await Test.createTestingModule({ controllers: [ReportsController], providers: [{ provide: ReportsService, useValue: service }] })
      .overrideGuard(JwtAuthGuard).useValue({ canActivate(c: any) { const req = c.switchToHttp().getRequest(); req.user = { id: 'synthetic', role: req.headers['x-test-role'] }; return true; } }).compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.listen(0, '127.0.0.1'); base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/admin/reports`;
  });
  afterAll(async () => { await app?.close(); });
  beforeEach(() => jest.clearAllMocks());
  it.each(['super_admin','program_manager','evaluator','viewer'])('allows %s to read and export every cohort', async role => {
    for (const suffix of [`?cohortId=${cohortId}`, `/rows?cohortId=${cohortId}&report=participants&page=2&limit=50`, `/export?cohortId=${cohortId}&format=csv`]) {
      const response = await fetch(base + suffix, { headers: { 'x-test-role': role } }); expect(response.status).toBe(200);
      if (suffix.startsWith('/export')) expect(response.headers.get('content-disposition')).toContain('attachment');
    }
  });
  it.each(['participant','mentor','organization',''])('denies %s report data and exports', async role => {
    for (const suffix of ['', '/rows', '/export']) expect((await fetch(`${base}${suffix}?cohortId=${cohortId}`, { headers: { 'x-test-role': role } })).status).toBe(403);
    expect(service.summary).not.toHaveBeenCalled(); expect(service.export).not.toHaveBeenCalled();
  });
  it.each(['cohortId=bad', `cohortId=${cohortId}&programmeStage=bad`, `cohortId=${cohortId}&startDate=bad`, `cohortId=${cohortId}&unexpected=true`])('rejects invalid query %s', async query => {
    expect((await fetch(`${base}?${query}`, { headers: { 'x-test-role': 'viewer' } })).status).toBe(400);
    expect(service.summary).not.toHaveBeenCalled();
  });
  it('bounds pagination, prevents export-format injection and permits read endpoints only', async () => {
    for (const suffix of [`/rows?cohortId=${cohortId}&report=participants&limit=1000`, `/rows?cohortId=${cohortId}&report=participants&page=0`, `/export?cohortId=${cohortId}&format=html`]) expect((await fetch(base + suffix, { headers: { 'x-test-role': 'super_admin' } })).status).toBe(400);
    expect((await fetch(`${base}?cohortId=${cohortId}`, { method: 'POST', headers: { 'x-test-role': 'super_admin' } })).status).toBe(404);
  });
});
