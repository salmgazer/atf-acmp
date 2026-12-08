import { CallHandler, ExecutionContext, ForbiddenException, Injectable, NestInterceptor, OnModuleInit } from "@nestjs/common";
import { AfterQueryEvent, BeforeQueryEvent, DataSource, EntitySubscriberInterface, QueryRunner } from "typeorm";
import { Observable } from "rxjs";
import { isParticipantView, participantViewContext, PARTICIPANT_VIEW_MESSAGE } from "./participant-view-context";

/** A backstop for accidental writes hidden inside GET handlers. */
@Injectable()
export class ParticipantViewQueryGuard implements EntitySubscriberInterface, OnModuleInit {
  private readonly internal = new WeakSet<QueryRunner>();
  private readonly temporary = new WeakMap<QueryRunner, string>();
  private readonly initializing = new WeakMap<QueryRunner, Promise<void>>();
  constructor(private readonly db: DataSource) {}
  onModuleInit() { this.db.subscribers.push(this); }
  private async management(runner: QueryRunner, operation: () => Promise<unknown>) {
    this.internal.add(runner);
    try { await operation(); } finally { this.internal.delete(runner); }
  }
  async beforeQuery(event: BeforeQueryEvent<unknown>) {
    if (!isParticipantView()) return;
    if (this.internal.has(event.queryRunner) && /^(START TRANSACTION|SET TRANSACTION READ ONLY|COMMIT|ROLLBACK)$/i.test(event.query.trim())) return;
    const sql = event.query.replace(/'(?:''|[^'])*'/g, "''").replace(/"(?:""|[^"])*"/g, '""').replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ").trim();
    const control = /^(START TRANSACTION|COMMIT|ROLLBACK|SAVEPOINT|RELEASE SAVEPOINT|SET TRANSACTION ISOLATION LEVEL (READ COMMITTED|REPEATABLE READ|SERIALIZABLE))\b/i.test(sql);
    if ((!control && !/^(SELECT|WITH|SHOW)\b/i.test(sql))
      || /\b(INSERT|UPDATE|DELETE|MERGE|INTO|ALTER|CREATE|DROP|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|NEXTVAL|SETVAL|SET_CONFIG|PG_ADVISORY_LOCK|PG_TERMINATE_BACKEND|PG_CANCEL_BACKEND)\b/i.test(sql)) throw new ForbiddenException(PARTICIPANT_VIEW_MESSAGE);
    const pending = this.initializing.get(event.queryRunner);
    if (pending) await pending;
    if (control || event.queryRunner.isTransactionActive) return;
    // PostgreSQL enforces read-only even for a SELECT that invokes a writing function.
    const initialization = this.management(event.queryRunner, async () => {
      try { await event.queryRunner.startTransaction(); await event.queryRunner.query("SET TRANSACTION READ ONLY"); }
      catch (error) { if (event.queryRunner.isTransactionActive) await event.queryRunner.rollbackTransaction(); throw error; }
    });
    this.initializing.set(event.queryRunner, initialization);
    try { await initialization; } finally { this.initializing.delete(event.queryRunner); }
    this.temporary.set(event.queryRunner, event.query);
  }
  async afterQuery(event: AfterQueryEvent<unknown>) {
    if (!isParticipantView() || this.internal.has(event.queryRunner)) return;
    if (event.success && /^START TRANSACTION\b/i.test(event.query.trim())) {
      await this.management(event.queryRunner, () => event.queryRunner.query("SET TRANSACTION READ ONLY"));
    }
    if (this.temporary.get(event.queryRunner) === event.query) {
      this.temporary.delete(event.queryRunner);
      await this.management(event.queryRunner, () => event.success ? event.queryRunner.commitTransaction() : event.queryRunner.rollbackTransaction());
    }
    if (event.error?.code === "25006") throw new ForbiddenException(PARTICIPANT_VIEW_MESSAGE);
  }
}

@Injectable()
export class ParticipantViewInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    const req = context.switchToHttp().getRequest();
    if (!req.user?.impersonation || !["GET", "HEAD"].includes(req.method)) return next.handle();
    context.switchToHttp().getResponse().setHeader("Cache-Control", "private, no-store");
    return new Observable(subscriber => participantViewContext.run(true, () => next.handle().subscribe(subscriber)));
  }
}
