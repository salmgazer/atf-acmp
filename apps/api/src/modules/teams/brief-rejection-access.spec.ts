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

describe("Brief rejection authorization through the actual HTTP endpoint", () => {
  let app: INestApplication, base: string;
  const id = "52f1db29-267c-4125-8dab-d7155293370f", actor = "836b9b32-1df7-44ea-87f7-d9039ee59728", briefId = "b590a2cf-af51-4857-9b57-34f72411c5c2";
  let role = "lead", status = "confirmed", teamId = id;
  const service = { rejectAssignedBrief: jest.fn(async () => ({ id, briefId: null })) };
  const database = { getRepository: () => ({ findOne: async ({ where }: any) => status === where.status ? { teamId, role, status, participantId: actor } : null }) };
  beforeAll(async () => {
    const module = await Test.createTestingModule({ controllers: [TeamsController], providers: [{ provide: TeamsService, useValue: service }] })
      .overrideInterceptor(AuditInterceptor).useValue({ intercept(_context: ExecutionContext, next: CallHandler) { return next.handle(); } }).compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalGuards({ canActivate(context: ExecutionContext) { const req = context.switchToHttp().getRequest(); req.user = { id: actor, role: req.headers['x-test-role'] || 'participant' }; return true; } }, new RolesGuard(new Reflector()), new ResourceAccessGuard(new Reflector(), database as any));
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.listen(0, '127.0.0.1'); base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/teams/${id}/reject-brief`;
  });
  beforeEach(() => { role = 'lead'; status = 'confirmed'; teamId = id; jest.clearAllMocks(); });
  afterAll(async () => { await app?.close(); });
  const post = (body: unknown, portalRole = 'participant') => fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-role': portalRole }, body: JSON.stringify(body) });
  const body = () => ({ briefId, reason: '  We need a problem that matches our experience.  ' });
  it('uses the authenticated lead identity and trims the required note', async () => {
    expect((await post(body())).status).toBe(200);
    expect(service.rejectAssignedBrief).toHaveBeenCalledWith(id, briefId, body().reason.trim(), actor);
  });
  it.each(['member', 'co_lead'])('rejects confirmed %s access before reaching the service', async memberRole => {
    role = memberRole; expect((await post(body())).status).toBe(403); expect(service.rejectAssignedBrief).not.toHaveBeenCalled();
  });
  it('rejects pending leads and leads of other teams', async () => {
    status = 'pending'; expect((await post(body())).status).toBe(403);
    status = 'confirmed'; teamId = briefId; expect((await post(body())).status).toBe(403);
    expect(service.rejectAssignedBrief).not.toHaveBeenCalled();
  });
  it.each(['viewer', 'evaluator', 'program_manager', 'super_admin', 'organization', 'mentor'])('does not permit %s to use the participant lead-only action', async portalRole => {
    expect((await post(body(), portalRole)).status).toBe(403); expect(service.rejectAssignedBrief).not.toHaveBeenCalled();
  });
  it.each([{ briefId, reason: '   ' }, { briefId: 'invalid', reason: 'A valid rejection reason.' }, { briefId }, { ...body(), participantId: actor }, { ...body(), reason: 'x'.repeat(2001) }])('validates the body and rejects spoofed actors: %j', async input => {
    expect((await post(input)).status).toBe(400); expect(service.rejectAssignedBrief).not.toHaveBeenCalled();
  });
});
