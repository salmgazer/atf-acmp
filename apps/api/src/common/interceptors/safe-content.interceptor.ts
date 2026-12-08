import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { mergeMap } from "rxjs";
import { redactSensitive, sanitizeRichContent } from "../services/safe-content";
import { UploadService } from "../services/upload.service";
import { SESSION_TOKEN_RESPONSE_FIELDS, SessionTokenField } from "../decorators/session-token-response.decorator";

@Injectable()
export class SafeContentInterceptor implements NestInterceptor {
  constructor(private readonly uploads: UploadService, private readonly reflector: Reflector) {}
  intercept(context: ExecutionContext, next: CallHandler) {
    const req = context.switchToHttp().getRequest();
    if (req.body) req.body = sanitizeRichContent(req.body);
    const tokenFields = this.reflector.getAllAndOverride<SessionTokenField[]>(SESSION_TOKEN_RESPONSE_FIELDS, [context.getHandler(), context.getClass()]) || [];
    return next.handle().pipe(mergeMap(value => this.uploads.signResponseUrls(redactSensitive(sanitizeRichContent(value), tokenFields))));
  }
}
