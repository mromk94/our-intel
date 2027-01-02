import { Injectable } from '@nestjs/common';
import { HttpException } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { ConnectActionsService } from './actions.service';
import { ConnectionsService } from './connections.service';
import type { AgentContext } from './credentials.service';
import { scopeDef } from './scope-registry';
import { CONNECT_ACTIONS } from './actions.registry';
import { MCP_TOOLS, type McpToolDef } from './mcp.tools';

type Json = Record<string, unknown>;

/** What the MCP layer adds around an engine response. */
interface ToolMeta {
  tool: string;
  requiredScope?: string;
}

const asResult = (payload: Json, meta: ToolMeta, isError = false): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
  structuredContent: payload as never,
  ...(isError ? { isError: true } : {}),
});

/**
 * MCP server factory — a stateless McpServer is built per request and
 * bound to the resolved AgentContext. Every action-backed tool is a
 * thin adapter over ConnectActionsService.execute: the same scope
 * checks, approval ladder, idempotency, rate limits and activity ledger
 * the REST plane uses. Nothing here re-implements business rules.
 */
@Injectable()
export class ConnectMcpService {
  constructor(
    private readonly actions: ConnectActionsService,
    private readonly connections: ConnectionsService,
  ) {}

  createServer(ctx: AgentContext): McpServer {
    const server = new McpServer(
      { name: 'our-intel-connect', version: '1.0.0' },
      {
        instructions:
          'OUR INTEL CONNECT — delegated access to the OUR INTEL civic intelligence platform. ' +
          'You act on behalf of the connected user under explicitly granted scopes; check ' +
          'get_connection_status / get_agent_permissions to see what is authorized. ' +
          'Reads execute immediately; approval-gated tools return PENDING_APPROVAL — tell the ' +
          'user what needs approving, then retry with the returned approvalId once approved. ' +
          'Never claim an action succeeded unless executionStatus is SUCCEEDED.\n\n' +
          'REPORT FILING WORKFLOW — when the user asks to file a report: ' +
          '(1) UNDERSTAND — extract category, location, time, description, ongoing-state, ' +
          'evidence from what the user said. (2) ASK for anything missing — never invent ' +
          'locations, times, descriptions or observations. (3) run list_categories and map ' +
          'to a real category id — never fabricate one. (4) run check_duplicate_reports and ' +
          'show possible matches without merging. (5) run prepare_report to create the draft. ' +
          '(6) SHOW the user the complete draft and require their explicit confirmation. ' +
          '(7) run submit_report — it needs the approvalId from your approval request. ' +
          '(8) Report back the publicRef, status, verification status and url. ' +
          'Attach evidence with attach_report_evidence after submission. ' +
          'NEVER fabricate eyewitness testimony, locations, dates, evidence or personal ' +
          'observations — every claim must come from the user\'s own words. ' +
          'Reports you prepare are stamped as AI-authored automatically.\n\n' +
          'CORROBORATION WORKFLOW — when the user asks to investigate or corroborate ' +
          'a report, work the four layers in order and never blur them: ' +
          '(1) AI-ASSISTED ASSESSMENT — get_report + list_evidence + find_related_reports, ' +
          'then file your analysis via assess_report. It is permanently labelled ' +
          'AI_ASSISTED_ASSESSMENT; it can NEVER change verification status. ' +
          '(2) SOURCE CORROBORATION — register_independent_source for each independent ' +
          'source (url, publisher, dates, excerpt, SUPPORTS/CONTRADICTS/CONTEXT). ' +
          'One supporting source NEVER makes a report verified — say so. ' +
          '(3) USER EYEWITNESS CONFIRMATION — only when the user says THEY witnessed ' +
          'it: quote their own testimony verbatim into confirm_eyewitness.statement. ' +
          'Never compose testimony or infer witnessing from their location. ' +
          '(4) PLATFORM VERIFICATION — only OUR INTEL human reviewers set official ' +
          'status. You can never award verification. Read the trail with ' +
          'get_verification_history; distinguish VERIFIED (platform-confirmed), ' +
          'CORROBORATED (community confirmations) and UNVERIFIED precisely. ' +
          'Use request_corroboration to flag a report seeking community corroboration.\n\n' +
          'ROUTE INTELLIGENCE — when the user asks about a journey ("check ' +
          'what\'s happening along my route tomorrow"): ' +
          '(1) identify endpoints — use get_saved_routes for a stored corridor ' +
          '(routeId), get_saved_locations for named places (geoFollow kind), or ' +
          'named localities. Raw lat/lng endpoints need the separately-granted ' +
          'locations:precise scope — if denied, ask the user to grant it or use ' +
          'a named place. (2) run analyze_route. (3) Brief them from the ' +
          'findings: what kind of disruption (flooding, closure, protest, ' +
          'accident, security, infrastructure), how far off-route, how severe, ' +
          'and the verification label — VERIFIED and CORROBORATED findings ' +
          'outrank UNVERIFIED; CONFLICTING means sources disagree, RESOLVED and ' +
          'OUTDATED are stale. Report what IS there, never invent incidents. ' +
          'Route geometry comes from a road-routing engine only when one is ' +
          'configured — otherwise it is a straight-line corridor estimate, and ' +
          'NEVER claim live traffic or delay data. (4) Offer save_route or ' +
          'monitor_route to keep watching the corridor.\n\n' +
          'PERSONAL INTEL ROUTINES — when the user asks for standing ' +
          'monitoring ("check my commute every morning", "watch this ' +
          'report", "alert me about outages"): create_routine with the ' +
          'matching kind and a real recurrence (weekday-morning commute → ' +
          '{kind:"daily", hour:7, weekdays:[1-5], tz:"Africa/Lagos"}; ' +
          'evening digest → {kind:"daily", hour:19}; frequent checks → ' +
          '{kind:"interval", everyMinutes:60}). Routines run server-side ' +
          'even when the user is offline — say so. Confirm the schedule ' +
          'and scope with the user before creating; the call is ' +
          'approval-gated. Routines only ever READ and notify — they can ' +
          'never publish or confirm anything. Manage them with ' +
          'list_routines / update_routine (pause|resume|edit) / ' +
          'delete_routine / get_routine_history.\n\n' +
          'WEBHOOKS — when polling is wasteful (watch for status changes, ' +
          'wait for corroboration, mirror activity to an external store): ' +
          'register_webhook creates a push subscription (approval-gated; ' +
          'store the returned signing secret — it is shown ONCE and ' +
          'verifies X-OI-Signature as t,v1 = HMAC-SHA256("t.body")). ' +
          'location.* events REQUIRE a geographic filter; payloads carry ' +
          'public fields only — coordinates only when the grant holds ' +
          'locations:precise AND precise:true. Inspect health with ' +
          'webhook_deliveries; a webhook failing persistently auto-disables.',
      },
    );
    for (const def of MCP_TOOLS) {
      server.registerTool(
        def.name,
        {
          description: this.describe(def),
          inputSchema: def.inputSchema,
          annotations: this.annotationsFor(def),
        },
        async (args) => this.call(def, ctx, args as Json),
      );
    }
    return server;
  }

  private describe(def: McpToolDef): string {
    if (!def.action) return def.description;
    const scope = scopeDef(this.scopeOf(def));
    const approval = scope?.tier !== 'AUTO' ? ' [approval-gated]' : '';
    return `${def.description} [scope: ${this.scopeOf(def)}${approval}]`;
  }

  private scopeOf(def: McpToolDef): string {
    // Scope lives on the action — two tool names share an action id.
    return CONNECT_ACTIONS[def.action ?? '']?.scope ?? '';
  }

  private annotationsFor(def: McpToolDef) {
    const scope = def.action ? this.scopeOf(def) : '';
    const tier = scope ? scopeDef(scope)?.tier : 'AUTO';
    const readOnly = scope?.endsWith(':read') || def.name === 'get_connection_status'
      || def.name === 'get_agent_permissions' || def.name === 'get_agent_activity';
    return {
      title: def.name.replaceAll('_', ' '),
      readOnlyHint: readOnly,
      destructiveHint: false,
      idempotentHint: readOnly,
      openWorldHint: true,
      _meta: { requiredScope: scope || null, approvalGated: tier !== 'AUTO' },
    } as never;
  }

  private async call(def: McpToolDef, ctx: AgentContext, args: Json): Promise<CallToolResult> {
    try {
      if (!def.action) return asResult(await this.accountTool(def.name, ctx), { tool: def.name });
      const { approvalId, idempotencyKey, ...input } = args;
      const res = await this.actions.execute(ctx, {
        action: def.action, input: { ...input, ...def.fixedInput },
        approvalId: approvalId as string | undefined,
        idempotencyKey: idempotencyKey as string | undefined,
      });
      const payload = res as Json;
      if (payload.executionStatus === 'PENDING_APPROVAL') {
        const appr = payload.approval as { id: string; expiresAt: string };
        return asResult({
          ...payload,
          guidance:
            `This action needs the user's approval. Tell the user: "I need your approval in OUR INTEL ` +
            `for ${def.name}". They approve at /connect → pending approvals. Then retry this tool ` +
            `with approvalId="${appr.id}". The approval expires at ${appr.expiresAt} and is single-use, ` +
            `bound to exactly this input.`,
        }, { tool: def.name, requiredScope: this.scopeOf(def) });
      }
      return asResult(payload, { tool: def.name, requiredScope: this.scopeOf(def) });
    } catch (err) {
      return asResult(this.errorPayload(err, def), { tool: def.name }, true);
    }
  }

  private async accountTool(name: string, ctx: AgentContext): Promise<Json> {
    if (name === 'get_connection_status') {
      await this.connections.recordActivity({
        userId: ctx.user.id, agentId: ctx.agent.id, connectionId: ctx.connection.id,
        action: 'mcp.get_connection_status', executionStatus: 'SUCCEEDED',
      });
      return {
        agent: {
          id: ctx.agent.id, clientId: ctx.agent.clientId, name: ctx.agent.name,
          provider: ctx.agent.provider, agentType: ctx.agent.agentType,
        },
        user: { id: ctx.user.id, handle: ctx.user.handle },
        connection: {
          id: ctx.connection.id, status: ctx.connection.status,
          permissionProfile: ctx.connection.permissionProfile,
          authorizedScopes: ctx.connection.authorizedScopes,
          connectedAt: ctx.connection.connectedAt,
          expiresAt: ctx.connection.expiresAt,
        },
      };
    }
    if (name === 'get_agent_permissions') {
      await this.connections.recordActivity({
        userId: ctx.user.id, agentId: ctx.agent.id, connectionId: ctx.connection.id,
        action: 'mcp.get_agent_permissions', executionStatus: 'SUCCEEDED',
      });
      return {
        permissions: ctx.connection.permissions.map((p) => ({
          key: p.permissionKey, level: p.permissionLevel,
          approvalRequired: p.approvalRequired, enabled: p.enabled,
        })),
      };
    }
    if (name === 'get_agent_activity') {
      const rows = await this.connections.activityForConnection(ctx.connection.id, 25);
      return { activity: rows as unknown as Json[] };
    }
    throw new Error(`Unknown account tool: ${name}`);
  }

  /** Machine-readable MCP error — isError result, never a JSON-RPC failure. */
  private errorPayload(err: unknown, def: McpToolDef): Json {
    if (err instanceof HttpException) {
      const body = err.getResponse() as { code?: string; message?: string } | string;
      const parsed = typeof body === 'object' ? body : {};
      const code = parsed.code ?? err.name.replace(/Exception$/, '').toUpperCase();
      const message = typeof body === 'object' ? (parsed.message ?? err.message) : body;
      const out: Json = { error: { code, message, status: err.getStatus() } };
      if (code === 'SCOPE_DENIED') {
        out.howToAuthorize =
          `The connection lacks the required scope. The user can grant it at OUR INTEL → ` +
          `/connect → this agent → permission editor (enable "${this.scopeOf(def)}"), or ` +
          `reconnect with a broader preset. You cannot grant it yourself.`;
      }
      if (code === 'APPROVAL_MISMATCH' || code === 'APPROVAL_CONSUMED' || code === 'APPROVAL_EXPIRED') {
        out.howToAuthorize =
          'Call this tool again without approvalId to raise a fresh approval request.';
      }
      return out;
    }
    return {
      error: {
        code: 'INTERNAL',
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
}
