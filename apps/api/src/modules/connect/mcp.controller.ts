import {
  Controller, Delete, Get, Post, Req, Res, UseGuards, UseInterceptors, VERSION_NEUTRAL,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { ApiExcludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Public } from '../../common/auth/public.decorator';
import { AgentTokenGuard, Agent } from './agent-token.guard';
import { AgentUsageInterceptor } from './usage.interceptor';
import { ConnectMcpService } from './mcp.service';
import { CONNECT_SCOPES } from './scope-registry';
import type { AgentContext } from './credentials.service';

/**
 * The MCP endpoint — Streamable HTTP transport, stateless per request.
 *
 * Auth is the SAME agent plane as the REST surface: `Bearer oi_at_…`
 * resolves to the full authority context (agent + grant + real user) via
 * AgentTokenGuard, so every tool call executes under the delegated grant
 * — MCP is a transport over the central action engine, not a new path
 * around it.
 *
 * Stateless mode (sessionIdGenerator: undefined) means any request can
 * hit any replica — no session affinity needed. The transport speaks
 * both plain-JSON and SSE response framing; clients negotiate via the
 * Accept header. Providers that only speak stdio can bridge through a
 * local MCP proxy pointed at this endpoint.
 */
@ApiTags('connect-mcp')
@Public()
@UseGuards(AgentTokenGuard)
@UseInterceptors(AgentUsageInterceptor)
@Controller({ path: 'connect/mcp', version: '1' })
export class ConnectMcpController {
  constructor(private readonly mcp: ConnectMcpService) {}

  @Post()
  @ApiOperation({ summary: 'MCP Streamable HTTP endpoint — JSON-RPC 2.0' })
  async handle(@Agent() ctx: AgentContext, @Req() req: Request, @Res() res: Response) {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined, // stateless — see class doc
      enableJsonResponse: true,
    });
    const server = this.mcp.createServer(ctx);
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req as never, res as never, req.body);
  }

  /**
   * Standalone SSE stream (GET) and session teardown (DELETE) — in
   * stateless mode the SDK answers these per spec (405/no-op), so we
   * delegate rather than hand-rolling.
   */
  @Get()
  @ApiExcludeEndpoint()
  async handleGet(@Agent() ctx: AgentContext, @Req() req: Request, @Res() res: Response) {
    await this.handle(ctx, req, res);
  }

  @Delete()
  @ApiExcludeEndpoint()
  async handleDelete(@Agent() ctx: AgentContext, @Req() req: Request, @Res() res: Response) {
    await this.handle(ctx, req, res);
  }
}

/**
 * RFC 9728 — OAuth protected-resource metadata. MCP clients that speak
 * the OAuth authorization flow discover where to authorize; CONNECT's
 * OAuth endpoint issues `oi_at_` tokens via the browser + device flows.
 * Served version-neutral AND under /v1 — clients probe both locations.
 */
@Public()
@Controller({ path: '.well-known', version: VERSION_NEUTRAL })
export class ConnectMcpMetadataController {
  constructor(private readonly config: ConfigService) {}

  @Get(['oauth-protected-resource', 'oauth-protected-resource/v1/connect/mcp'])
  @ApiExcludeEndpoint()
  protectedResource(@Req() req: Request) {
    const base = `${req.protocol}://${req.get('host')}`;
    return {
      resource: `${base}/api/v1/connect/mcp`,
      authorization_servers: [base],
      bearer_methods_supported: ['header'],
      scopes_supported: Object.keys(CONNECT_SCOPES),
      resource_documentation: `${base}/docs/connect`,
    };
  }

  /**
   * RFC 8414 — authorization-server metadata. Remote-MCP providers
   * (ChatGPT connectors, claude.ai, generic OAuth clients) discover the
   * endpoints + grant types + PKCE requirement from here; the authorize
   * endpoint is the web consent screen, not an API route.
   */
  @Get('oauth-authorization-server')
  @ApiExcludeEndpoint()
  authorizationServer(@Req() req: Request) {
    const api = `${req.protocol}://${req.get('host')}/api`;
    const web = this.config.get<string>('web.baseUrl') ?? 'http://localhost:3000';
    return {
      issuer: api.replace(/\/api$/, ''),
      authorization_endpoint: `${web}/connect/authorize`,
      token_endpoint: `${api}/v1/oauth/token`,
      registration_endpoint: `${api}/v1/oauth/register`,
      device_authorization_endpoint: `${api}/v1/oauth/device/code`,
      grant_types_supported: [
        'authorization_code', 'refresh_token',
        'urn:ietf:params:oauth:grant-type:device_code',
      ],
      response_types_supported: ['code'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['client_secret_post', 'none'],
      scopes_supported: Object.keys(CONNECT_SCOPES),
      service_documentation: `${web}/developers/docs`,
    };
  }
}
