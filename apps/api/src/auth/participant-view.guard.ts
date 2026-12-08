import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { JwtPayload, JwtStrategy } from "./strategies/jwt.strategy";
import { PARTICIPANT_VIEW_END_PATH, PARTICIPANT_VIEW_MESSAGE } from "./participant-view-context";

/** Runs before public-route bypasses as well as ordinary authentication. */
@Injectable()
export class ParticipantViewGuard implements CanActivate {
  constructor(private readonly jwt: JwtService, private readonly strategy: JwtStrategy) {}
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    const token = /^Bearer (.+)$/i.exec(req.headers.authorization || "")?.[1];
    const claims = token && this.jwt.decode<JwtPayload>(token);
    if (!claims || typeof claims !== "object" || !claims.participantViewId) return true;
    let payload: JwtPayload;
    try { payload = await this.jwt.verifyAsync<JwtPayload>(token); }
    catch { throw new UnauthorizedException("Participant view has expired. Return to staff to start another view."); }
    req.user = await this.strategy.validate(payload);
    const path = String(req.path || req.url).split("?", 1)[0].replace(/^\/api(?=\/)/, "").replace(/\/$/, "");
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && !(req.method === "POST" && path === PARTICIPANT_VIEW_END_PATH)) throw new ForbiddenException(PARTICIPANT_VIEW_MESSAGE);
    return true;
  }
}
