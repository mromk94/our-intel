import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { createHash } from 'node:crypto';
import type { User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ConfigService } from '@nestjs/config';
import { ConnectionsService } from './connections.service';
import { CredentialsService } from './credentials.service';
import { AGENT_CLIENT_PREFIX } from './scope-registry';
import { isValidRedirectUri } from './developer.service';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export interface ProviderAdapter {
  key: string;
  name: string;
  /** Monogram shown on the integration card — no remote logos. */
  initials: string;
  color: string;
  tagline: string;
  /** How the provider reaches us — drives which artifacts matter. */
  transport: 'mcp' | 'mcp-proxy' | 'rest' | 'hybrid';
  authModes: ('oauth' | 'bearer-token' | 'client-credentials')[];
  /**
   * supported — the provider's own mechanics are implemented + verified
   *           end-to-end (metadata, OAuth, MCP transport).
   * manual    — works through our generic MCP/REST surface; the user
   *           configures it by hand.
   * limited   — partial fit; the card explains what's missing.
   */
  status: 'supported' | 'manual' | 'limited';
  statusNote: string;
  steps: string[];
  /** Show oi_at_/oi_rt_ after connecting (local clients that hold tokens). */
  needsCredentials: boolean;
  /** Show agt_/oi_sk_ (cloud connectors that hold the OAuth client). */
  needsClientCreds: boolean;
  /** Known provider OAuth callback URLs — registered on the agent at
   *  provision so consent redirects pass the exact-match allowlist. */
  oauthRedirectUris?: string[];
  capabilities: string[];
  requirements: string[];
  troubleshooting: { q: string; a: string }[];
}

export interface ProviderStatus {
  key: string;
  agents: { id: string; clientId: string; name: string; status: string }[];
  connected: boolean;
  connections: { id: string; status: string; permissionProfile: string | null; lastActivityAt: string | null; expiresAt: string | null }[];
}

/**
 * CONNECT-14 — external-AI provider compatibility layer. Adapters are
 * pure descriptors + provisioning helpers — no provider business logic
 * lives in the core agent system; every provider resolves to the same
 * agent/grant/credential architecture.
 */
@Injectable()
export class ProvidersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly connections: ConnectionsService,
    private readonly credentials: CredentialsService,
  ) {}

  catalog(apiBase: string, webBase: string): ProviderAdapter[] {
    const mcp = `${apiBase}/v1/connect/mcp`;
    const fill = (s: string) => s
      .replaceAll('{{mcp}}', mcp)
      .replaceAll('{{api}}', apiBase)
      .replaceAll('{{web}}', webBase);
    const render = (steps: string[]) => steps.map(fill);
    const renderQa = (qa: { q: string; a: string }[]) =>
      qa.map((t) => ({ q: fill(t.q), a: fill(t.a) }));

    return [
      {
        key: 'chatgpt',
        name: 'ChatGPT',
        initials: 'GPT',
        color: '#10a37f',
        tagline: 'OpenAI — custom MCP apps (developer mode)',
        transport: 'mcp',
        authModes: ['oauth'],
        status: 'supported',
        statusNote: 'Remote MCP + OAuth 2.0 — the full connector contract (metadata discovery, dynamic registration, PKCE, tokens) is live.',
        steps: render([
          'In ChatGPT, open Settings → Apps & connectors → Developer mode (paid plans).',
          'Create a new app/connector with the MCP server URL: {{mcp}}',
          'ChatGPT discovers OAuth automatically — leave auth on OAuth. If it asks for credentials, paste the client id + secret generated below.',
          'Approve the OUR INTEL consent screen that opens.',
          'Come back here — the card turns Connected once the grant lands.',
        ]),
        needsCredentials: false,
        needsClientCreds: true,
        oauthRedirectUris: [
          'https://chatgpt.com/connector_platform_oauth_redirect',
          'https://chat.openai.com/connector_platform_oauth_redirect',
        ],
        capabilities: [
          'Search reports + geodata inside ChatGPT',
          'Route intelligence + saved-route monitors',
          'Webhook event subscriptions',
          'All 56 tools, scoped by your grant',
        ],
        requirements: [
          'Requires a ChatGPT plan with developer-mode connectors (or a Team/Enterprise workspace).',
          'The MCP URL must be publicly reachable over HTTPS — localhost works only for same-machine dev.',
        ],
        troubleshooting: renderQa([
          { q: 'Connector added but no tools appear', a: 'Re-open the app settings and confirm the OAuth flow completed — a missing grant means the consent screen was never approved. Check this card shows Connected.' },
          { q: '"server not reachable" in ChatGPT', a: 'The MCP URL must be HTTPS and publicly reachable. For local dev, tunnel it (ngrok/cloudflared) and use the public URL.' },
          { q: 'Actions silently refused', a: 'The grant may lack the scope — open Connect AI → the connection → Permissions and enable what the action needs. Approval-tier actions also need a human confirmation each call.' },
        ]),
      },
      {
        key: 'claude',
        name: 'Claude',
        initials: 'CL',
        color: '#d97757',
        tagline: 'Anthropic — claude.ai connectors + Claude Desktop',
        transport: 'mcp',
        authModes: ['oauth', 'bearer-token'],
        status: 'supported',
        statusNote: 'claude.ai uses remote MCP + OAuth; Claude Desktop/CLI attach with a bearer token — both paths live.',
        steps: render([
          'claude.ai: Settings → Integrations → Add more → paste the MCP URL: {{mcp}} and approve the OUR INTEL consent screen.',
          'Claude Desktop / Claude Code: claude mcp add --transport http our-intel {{mcp}} --header "Authorization: Bearer <access token>"',
          'Get the access token by connecting below — a pair is generated for you.',
          'Come back here — the card turns Connected once the grant lands.',
        ]),
        needsCredentials: true,
        needsClientCreds: true,
        oauthRedirectUris: [
          'https://claude.ai/api/mcp/auth_callback',
          'https://claude.com/api/mcp/auth_callback',
        ],
        capabilities: [
          'Search reports + geodata inside Claude',
          'Route intelligence + persistent routines',
          'Webhook event subscriptions',
          'All 56 tools, scoped by your grant',
        ],
        requirements: [
          'claude.ai connectors require a plan that supports integrations.',
          'Claude Desktop needs the claude CLI (or MCP settings file) — see the manual path.',
        ],
        troubleshooting: renderQa([
          { q: 'claude mcp add fails', a: 'Update the Claude CLI, then verify the token: curl {{api}}/v1/agent/me -H "Authorization: Bearer <token>".' },
          { q: 'Tools disappear after ~1h', a: 'The access token expired — refresh via POST {{api}}/v1/oauth/token with the refresh token, then re-add the server.' },
          { q: 'Consent screen loops', a: 'Third-party cookies blocked — allow our domain or use the Desktop path instead.' },
        ]),
      },
      {
        key: 'gemini',
        name: 'Gemini',
        initials: 'GM',
        color: '#4285f4',
        tagline: 'Google — Gemini CLI (MCP) or REST for the app',
        transport: 'hybrid',
        authModes: ['bearer-token'],
        status: 'manual',
        statusNote: 'Gemini CLI speaks MCP over HTTP with a bearer header — verified. The consumer Gemini app has no remote-MCP slot; use the REST API.',
        steps: render([
          'Gemini CLI: add to ~/.gemini/settings.json → "mcpServers": { "our-intel": { "httpUrl": "{{mcp}}", "headers": { "Authorization": "Bearer <access token>" } } }',
          'Gemini app (web/mobile): no remote-MCP support — call the REST API from a small proxy agent instead: POST {{api}}/v1/agent/actions with the access token.',
          'Connect below to mint the access token.',
        ]),
        needsCredentials: true,
        needsClientCreds: false,
        capabilities: [
          'All tools via Gemini CLI MCP',
          'Full REST surface for custom integrations',
          'Webhook event subscriptions',
        ],
        requirements: [
          'Gemini CLI required for the MCP path — install via npm (@google/gemini-cli).',
          'The Gemini web/mobile app cannot connect directly — that is a provider limitation, not a configuration issue.',
        ],
        troubleshooting: renderQa([
          { q: 'settings.json not picked up', a: 'Restart the CLI; run gemini with --debug to see MCP load errors. Verify the URL with curl.' },
          { q: 'Where do I put the token in the Gemini app?', a: 'Nowhere — the app has no connector surface. Use the CLI path or a small REST proxy agent.' },
        ]),
      },
      {
        key: 'custom-mcp',
        name: 'Custom MCP client',
        initials: 'MC',
        color: '#6ea8fe',
        tagline: 'Any MCP-compatible client — Cursor, custom bots, proxies',
        transport: 'mcp-proxy',
        authModes: ['bearer-token', 'oauth'],
        status: 'supported',
        statusNote: 'Streamable-HTTP MCP + Bearer — stateless, spec-conformant. Stdio clients bridge via mcp-remote or any local proxy.',
        steps: render([
          'Point your client at the MCP endpoint: {{mcp}}',
          'Authenticate with header: Authorization: Bearer <access token>',
          'Stdio-only clients: npx mcp-remote {{mcp}} --header "Authorization: Bearer <access token>"',
          'Run tools/list to see the live catalog — your token only sees granted scopes.',
        ]),
        needsCredentials: true,
        needsClientCreds: false,
        capabilities: [
          'Full 56-tool catalog',
          'JSON-Schema tool defs — works with any MCP client',
          'Scoped per grant; approval-tier actions pend on the user',
        ],
        requirements: [
          'Client must support Streamable HTTP transport (or use a stdio→HTTP proxy).',
        ],
        troubleshooting: renderQa([
          { q: 'tools/list returns fewer tools than docs', a: 'The catalog is filtered by granted scopes — expand the grant under Connect AI → Permissions.' },
          { q: 'SSE stream never opens', a: 'Send Accept: application/json, text/event-stream — the transport negotiates per request.' },
        ]),
      },
      {
        key: 'custom-rest',
        name: 'Custom REST agent',
        initials: 'REST',
        color: '#9d8cff',
        tagline: 'Your own agent over the REST API — any language',
        transport: 'rest',
        authModes: ['bearer-token', 'client-credentials'],
        status: 'supported',
        statusNote: 'Full REST agent plane + OAuth refresh rotation + webhooks. The docs page has copy-paste requests and the error contract.',
        steps: render([
          'Connect below — an access + refresh pair is minted for your agent.',
          'Call any agent-plane endpoint: Authorization: Bearer <access token>',
          'Execute actions via POST {{api}}/v1/agent/actions {action, input}',
          'See example requests + responses in the docs: {{web}}/developers/docs#examples',
        ]),
        needsCredentials: true,
        needsClientCreds: true,
        capabilities: [
          'Every action the action engine exposes',
          'Webhooks + deliveries',
          'Tasks, approvals, routines',
          'Idempotent executions',
        ],
        requirements: [],
        troubleshooting: renderQa([
          { q: '401 immediately', a: 'Token prefix must be oi_at_ — check you copied the access token, not the refresh token.' },
          { q: 'SCOPE_DENIED on an action', a: 'The grant lacks the scope — enable it under Connect AI → Permissions, or pick a narrower action.' },
        ]),
      },
      {
        key: 'automation',
        name: 'Automation platforms',
        initials: 'ZA',
        color: '#f5a623',
        tagline: 'Zapier / Make / n8n — webhooks out, REST actions in',
        transport: 'rest',
        authModes: ['bearer-token'],
        status: 'supported',
        statusNote: 'Outbound: signed webhook deliveries to your platform\'s catch URL. Inbound: REST actions with a bearer token.',
        steps: render([
          'Outbound: create a Catch Hook / webhook trigger in your platform, paste its URL here as a webhook (Connect AI → Webhooks), pick events.',
          'Inbound: connect below for an access token, then call POST {{api}}/v1/agent/actions from HTTP-request steps.',
          'Verify deliveries: every POST carries X-OI-Signature — verify the HMAC in your platform if it supports scripting.',
        ]),
        needsCredentials: true,
        needsClientCreds: false,
        capabilities: [
          'Signed event push (all webhook event types)',
          'REST actions from workflow steps',
          'Delivery history + retries',
        ],
        requirements: [
          'Your platform needs either an HTTP-request step (inbound) or a webhook catch trigger (outbound).',
          'Webhook endpoints must be public HTTPS.',
        ],
        troubleshooting: renderQa([
          { q: 'Webhook deliveries all failing', a: 'Check Connect AI → Webhooks → deliveries — a dead catch URL retries then marks FAILED; fix the URL and it resumes.' },
          { q: 'Signature verification unsupported', a: 'Deliveries still work — verification is recommended, not required.' },
        ]),
      },
    ];
  }

  /** Per-user onboarding state — which providers already have live grants. */
  async onboarding(user: User, apiBase: string, webBase: string) {
    const catalog = this.catalog(apiBase, webBase);
    const agents = await this.prisma.connectAgent.findMany({
      where: { developerId: user.id, provider: { in: catalog.map((p) => p.key) } },
      select: { id: true, clientId: true, name: true, provider: true, status: true },
    });
    const agentIds = agents.map((a) => a.id);
    const connections = await this.prisma.connectConnection.findMany({
      where: { userId: user.id, agentId: { in: agentIds } },
      select: { id: true, agentId: true, status: true, lastActivityAt: true, expiresAt: true, permissionProfile: true },
    });
    // OAuth-consented grants to agents the user doesn't own — DCR-registered
    // clients (registry-owned) and third-party developer apps. Surfaced so a
    // provider that connected via its own OAuth client still shows Connected.
    const external = await this.prisma.connectConnection.findMany({
      where: { userId: user.id, status: 'ACTIVE', agent: { developerId: { not: user.id } } },
      select: {
        id: true, status: true, lastActivityAt: true, expiresAt: true, permissionProfile: true,
        agent: { select: { id: true, clientId: true, name: true, provider: true, status: true } },
      },
    });
    const statuses: Record<string, ProviderStatus> = {};
    for (const p of catalog) {
      const pAgents = agents.filter((a) => a.provider === p.key);
      const pConns = connections.filter((c) => pAgents.some((a) => a.id === c.agentId));
      const pExternal = external.filter((c) => c.agent.provider === p.key);
      statuses[p.key] = {
        key: p.key,
        agents: [
          ...pAgents.map((a) => ({ id: a.id, clientId: a.clientId, name: a.name, status: a.status })),
          ...pExternal.map((c) => c.agent),
        ],
        connected: pConns.some((c) => c.status === 'ACTIVE') || pExternal.length > 0,
        connections: [
          ...pConns.map((c) => ({
            id: c.id, status: c.status, permissionProfile: c.permissionProfile ?? null,
            lastActivityAt: c.lastActivityAt?.toISOString() ?? null,
            expiresAt: c.expiresAt?.toISOString() ?? null,
          })),
          ...pExternal.map((c) => ({
            id: c.id, status: c.status, permissionProfile: c.permissionProfile ?? null,
            lastActivityAt: c.lastActivityAt?.toISOString() ?? null,
            expiresAt: c.expiresAt?.toISOString() ?? null,
          })),
        ],
      };
    }
    return { providers: catalog, statuses };
  }

  /**
   * Provision the pieces a provider needs: a provider-tagged agent
   * (client_id + optional client secret), an ACTIVE connection under a
   * preset, and a fresh credential pair for token-holding clients.
   * Idempotent — re-running returns the same agent + connection with a
   * freshly-rotated pair.
   */
  async provision(user: User, providerKey: string, opts: {
    preset?: string; secret?: boolean; expiresInDays?: number;
  } = {}) {
    const adapter = this.catalog('', '').find((p) => p.key === providerKey);
    if (!adapter) throw new NotFoundException(`Unknown provider: ${providerKey}`);

    const name = `${adapter.name} connector`;
    let agent = await this.prisma.connectAgent.findFirst({
      where: { developerId: user.id, provider: providerKey, status: { not: 'REVOKED' } },
      orderBy: { createdAt: 'desc' },
    });
    if (!agent) {
      agent = await this.prisma.connectAgent.create({
        data: {
          name, provider: providerKey, developerId: user.id,
          clientId: `${AGENT_CLIENT_PREFIX}${randomBytes(8).toString('hex')}`,
        },
      });
      await this.prisma.auditLog.create({
        data: {
          actorId: user.id, action: 'connect.provider.agent_provisioned',
          targetType: 'connect_agent', targetId: agent.id,
          metadata: { provider: providerKey } as never,
        },
      });
    }
    if (agent.status !== 'ACTIVE') {
      throw new BadRequestException(`Provisioned agent is ${agent.status.toLowerCase()} — reactivate it first`);
    }

    // Register the provider's known OAuth callbacks — the exact-match
    // allowlist would otherwise reject consent redirects.
    if (adapter.oauthRedirectUris?.length) {
      const merged = [...new Set([...agent.redirectUris, ...adapter.oauthRedirectUris])];
      if (merged.length !== agent.redirectUris.length) {
        agent = await this.prisma.connectAgent.update({
          where: { id: agent.id }, data: { redirectUris: merged },
        });
      }
    }

    let clientSecret: string | null = null;
    if (opts.secret) {
      clientSecret = `oi_sk_dev_${randomBytes(24).toString('hex')}`;
      await this.prisma.connectAgent.update({
        where: { id: agent.id }, data: { clientSecretHash: sha(clientSecret) },
      });
    }

    // Idempotent: a live grant means "re-issue credentials", not "error".
    const existing = await this.prisma.connectConnection.findUnique({
      where: { userId_agentId: { userId: user.id, agentId: agent.id } },
    });
    let connection; let pair;
    if (existing?.status === 'ACTIVE') {
      connection = existing;
      await this.credentials.revokeFamily(existing.id);
      pair = await this.credentials.issuePair(existing.id);
    } else {
      const out = await this.connections.connect(user, {
        agentId: agent.id,
        preset: opts.preset ?? 'research_assistant',
        expiresInDays: opts.expiresInDays,
      });
      connection = out.connection;
      pair = out.credentials;
    }

    return {
      agent: { id: agent.id, clientId: agent.clientId, name: agent.name, provider: agent.provider, status: agent.status },
      clientId: agent.clientId,
      clientSecret,
      connection,
      credentials: pair,
      adapter,
    };
  }
}
