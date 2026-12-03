import "reflect-metadata";
import { Test } from "@nestjs/testing";
import { CallHandler, ExecutionContext, INestApplication, ValidationPipe } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { AddressInfo } from "net";
import { TeamsController } from "./teams.controller";
import { TeamsService } from "./teams.service";
import { AuditInterceptor } from "@/common/interceptors/audit.interceptor";
import { ResourceAccessGuard } from "@/common/guards/resource-access.guard";
import { RolesGuard } from "@/auth/guards/roles.guard";

describe("Team recruitment control over HTTP", () => {
  let app: INestApplication, base: string;
  const id = "52f1db29-267c-4125-8dab-d7155293370f", actor = "836b9b32-1df7-44ea-87f7-d9039ee59728";
  let role = "lead", status = "confirmed", memberTeamId = id;
  const service = { updateRecruitment: jest.fn(async (_id, recruitmentOpen) => ({ id, recruitmentOpen })) };
  const database = { getRepository: () => ({ findOne: async ({ where }: any) => status === where.status ? { teamId: memberTeamId, role, status, participantId: actor } : null }) };
  beforeAll(async () => {
    const module = await Test.createTestingModule({ controllers: [TeamsController], providers: [{ provide: TeamsService, useValue: service }] })
      .overrideInterceptor(AuditInterceptor).useValue({ intercept(_context: ExecutionContext, next: CallHandler) { return next.handle(); } }).compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalGuards({ canActivate(context: ExecutionContext) { const req = context.switchToHttp().getRequest(); req.user = { id: actor, role: req.headers['x-test-role'] || 'participant' }; return true; } }, new RolesGuard(new Reflector()), new ResourceAccessGuard(new Reflector(), database as any));
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true, transformOptions: { enableImplicitConversion: true } }));
    await app.listen(0, '127.0.0.1'); base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/teams/${id}/recruitment`;
  });
  beforeEach(() => { role = 'lead'; status = 'confirmed'; memberTeamId = id; jest.clearAllMocks(); });
  afterAll(async () => { await app?.close(); });
  const patch = (body: unknown, portalRole = 'participant') => fetch(base, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'x-test-role': portalRole }, body: JSON.stringify(body) });
  it.each([false, true])('passes literal %s and the authenticated lead ID to the service', async recruitmentOpen => {
    const response = await patch({ recruitmentOpen }); expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id, recruitmentOpen });
    expect(service.updateRecruitment).toHaveBeenCalledWith(id, recruitmentOpen, actor);
  });
  it.each(['member', 'co_lead'])('denies the confirmed %s', async memberRole => {
    role = memberRole; expect((await patch({ recruitmentOpen: false })).status).toBe(403); expect(service.updateRecruitment).not.toHaveBeenCalled();
  });
  it('denies pending leads and leaders of another team', async () => {
    status = 'pending'; expect((await patch({ recruitmentOpen: false })).status).toBe(403);
    status = 'confirmed'; memberTeamId = actor; expect((await patch({ recruitmentOpen: false })).status).toBe(403);
    expect(service.updateRecruitment).not.toHaveBeenCalled();
  });
  it.each(['viewer', 'evaluator', 'program_manager', 'super_admin', 'organization', 'mentor'])('keeps the lead-only action unavailable to %s', async portalRole => {
    expect((await patch({ recruitmentOpen: false }, portalRole)).status).toBe(403); expect(service.updateRecruitment).not.toHaveBeenCalled();
  });
  it.each([{}, { recruitmentOpen: 'false' }, { recruitmentOpen: 0 }, { recruitmentOpen: null }, { recruitmentOpen: false, participantId: actor }])('rejects invalid and spoofed request bodies: %j', async input => {
    expect((await patch(input)).status).toBe(400); expect(service.updateRecruitment).not.toHaveBeenCalled();
  });
});
