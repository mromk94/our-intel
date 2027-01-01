import {
  CanActivate,
  ExecutionContext,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  ForbiddenException,
  createParamDecorator,
} from '@nestjs/common';
import type { ExecutionContext as EC } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { CredentialsService, AgentContext } from './credentials.service';
import { ConnectionsService } from './connections.service';
import { ACCESS_TOKEN_PREFIX } from './scope-registry';

export const AGENT_SCOPE = 'connect:scope';
export const RequireAgentScope = (scope: string) => SetMetadata(AGENT_SCOPE, scope);

/** Injects the resolved AgentContext on agent-plane routes. */
export const Agent = createParamDecorator(
  (_: unknown, ctx: EC): AgentContext => ctx.switchToHttp().getRequest().agentCtx,
);

interface AgentRequest {
  headers: Record<string, string | string[] | undefined>;
  ip?: string;
  agentCtx?: AgentContext;
  user?: AgentContext['user'];
}

/**
 * Agent-plane authentication — mirrors ApiKeyGuard's placement: the
 * route is @Public() to the session guard, and this guard owns auth.
 *
 * Every request resolves to the five-part authority context: the real
 * user, the connected agent, the live grant, and (with
 * @RequireAgentScope) the requested action checked against the
 * granted scope set. A session token is never accepted here — the
 * planes are disjoint by token shape.
 */
@Injectable()
export class AgentTokenGuard implements CanActivate {
  constructor(
    private readonly credentials: CredentialsService,
    private readonly connections: ConnectionsService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AgentRequest>();
    const header = req.headers['authorization'];
    const token = typeof header === 'string' && header.startsWith(`Bearer ${ACCESS_TOKEN_PREFIX}`)
      ? header.slice(7).trim()
      : undefined;
    if (!token) {
      throw new UnauthorizedException('Missing agent access token — send Bearer oi_at_…');
    }

    const ctx = await this.credentials.resolve(token);
    if (!ctx) {
      throw new UnauthorizedException('Invalid or expired agent credential');
    }

    const scope = this.reflector.get<string>(AGENT_SCOPE, context.getHandler());
    if (scope) {
      const granted = await this.connections.checkScope(ctx.connection.id, scope);
      if (!granted) {
        await this.connections.recordActivity({
          userId: ctx.user.id, agentId: ctx.agent.id, connectionId: ctx.connection.id,
          action: `scope_denied:${scope}`, executionStatus: 'DENIED',
          metadata: { route: true }, ip: req.ip,
        });
        throw new ForbiddenException({ code: 'SCOPE_DENIED', message: `Grant lacks the required scope: ${scope}` });
      }
    }

    req.agentCtx = ctx;
    req.user = ctx.user; // downstream services see the real user
    return true;
  }
}
