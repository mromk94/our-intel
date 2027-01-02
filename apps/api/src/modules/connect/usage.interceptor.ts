import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { DeveloperService } from './developer.service';
import type { AgentContext } from './credentials.service';

interface AgentPlaneRequest {
  method?: string;
  route?: { path?: string };
  baseUrl?: string;
  agentCtx?: AgentContext;
}

/**
 * CONNECT-13 — usage accounting for the developer portal. Bound on the
 * agent-plane controllers; every authenticated request rolls up into
 * connect_usage_counters (agent, hour, endpoint, ok/fail). Fire-and-
 * forget — accounting must never fail or delay the request.
 */
@Injectable()
export class AgentUsageInterceptor implements NestInterceptor {
  constructor(private readonly developer: DeveloperService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<AgentPlaneRequest>();
    const agentId = req.agentCtx?.agent.id;
    if (!agentId) return next.handle();
    const endpoint = `${req.method ?? 'GET'} ${req.route?.path ?? req.baseUrl ?? 'unknown'}`;
    return next.handle().pipe(
      tap({
        next: () => this.developer.recordUsage(agentId, endpoint, true),
        error: () => this.developer.recordUsage(agentId, endpoint, false),
      }),
    );
  }
}
