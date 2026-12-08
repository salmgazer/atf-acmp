import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { PATH_METADATA } from "@nestjs/common/constants";
import { DataSource } from "typeorm";
import { IS_PUBLIC_KEY } from "../decorators/public.decorator";
import { participantBriefUndertaking } from "../services/brief-undertaking";

/** Enforce personal acceptance on the API, including older and direct clients. */
@Injectable()
export class BriefUndertakingGuard implements CanActivate {
  constructor(private readonly db: DataSource, private readonly reflector: Reflector) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    if (req.user?.role !== "participant" || req.user.impersonation || this.reflector.getAllAndOverride(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()])) return true;
    const base = String(this.reflector.get(PATH_METADATA, context.getClass()) || "");
    const route = String(this.reflector.get(PATH_METADATA, context.getHandler()) || "").replace(/^\//, "");
    // Personal account recovery, consent, programme summaries and notifications
    // remain available; no partner files or full brief payloads travel here.
    if (["auth", "participants", "brief-undertakings", "notifications", "cohorts", "verticals", "health"].includes(base)) return true;
    if (base === "team-workflow" && req.method === "GET" && !route) return true;
    if (base === "teams" && req.method === "POST" && route === ":id/reject-brief") return true;
    const status = await participantBriefUndertaking(this.db.manager, req.user.id);
    if (status.required) throw new ForbiddenException({ statusCode: 403, code: "BRIEF_UNDERTAKING_REQUIRED", message: "Accept the data use and confidentiality undertaking for your assigned brief before continuing." });
    return true;
  }
}
