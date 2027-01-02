import { z } from 'zod';

/**
 * MCP tool manifest — every tool maps 1:1 onto a CONNECT action id, so
 * MCP is a transport over the SAME central engine (CONNECT-05): same
 * scope enforcement, same approval ladder, same ledger. Three account
 * tools are native introspection (connection self-state — no scope
 * required, they only reveal what the token already proves).
 */
export interface McpToolDef {
  /** MCP tool name (snake_case per MCP convention). */
  name: string;
  /** CONNECT catalog action id — null for native introspection tools. */
  action: string | null;
  /** Arguments the tool pins itself — merged OVER caller input. */
  fixedInput?: Record<string, unknown>;
  description: string;
  inputSchema: Record<string, z.ZodTypeAny>;
}

const s = (max = 500) => z.string().trim().min(1).max(max);
const opt = (t: z.ZodTypeAny) => t.optional();
const lim = z.number().int().min(1).max(100).optional();

/** Shared execution knobs on every action-backed tool. */
const EXEC = {
  approvalId: opt(s(60).describe(
    'Id of a user-approved ConnectApproval — REQUIRED when the tool is approval-gated. ' +
    'First call without it returns PENDING_APPROVAL; the user approves in OUR INTEL; retry with this id.')),
  idempotencyKey: opt(s(120).describe(
    'Replay-safe key — retrying the same key returns the stored execution instead of re-running.')),
};

const GEO = { targetType: z.enum(['COUNTRY', 'ADMIN_AREA', 'LOCALITY', 'LANDMARK']), targetId: s() };
const SEARCH_FILTERS = {
  countryId: opt(s()), adminAreaId: opt(s()), localityId: opt(s()),
  categoryId: opt(s()), subcategoryId: opt(s()),
  from: opt(z.string().max(40)), to: opt(z.string().max(40)),
  verification: opt(z.enum(['UNVERIFIED', 'CORROBORATED', 'VERIFIED', 'DISPUTED', 'FALSE_OR_RETRACTED'])),
  incidentStatus: opt(z.enum(['DEVELOPING', 'ESCALATING', 'STABILIZING', 'RESOLVED', 'MONITORING'])),
  cursor: opt(z.string().max(100)), limit: lim,
};
const DRAFT = {
  reportType: opt(z.enum(['OBSERVATION', 'INCIDENT', 'ANNOUNCEMENT', 'INTELLIGENCE', 'REQUEST', 'CLIP'])),
  categoryId: opt(s()), subcategoryId: opt(s()),
  title: opt(s(200)), description: opt(s(2000)),
  countryId: opt(s()), adminAreaId: opt(s()), localityId: opt(s()), landmarkId: opt(s()),
  lng: opt(z.number().min(-180).max(180)), lat: opt(z.number().min(-90).max(90)),
  eventAt: opt(z.string().max(40)), anonymousDisplay: opt(z.boolean()),
  language: opt(z.string().min(2).max(5)), addressText: opt(s(300)),
};

const ROUTE_ENDPOINT = z.object({
  kind: z.enum(['point', 'locality', 'adminArea', 'landmark', 'geoFollow']).describe(
    'point = raw lat/lng (requires the independently-granted locations:precise scope); ' +
    'locality/adminArea/landmark = named places (require locations:read); ' +
    'geoFollow = one of the user\'s saved locations (requires locations:read).'),
  lat: opt(z.number().min(-90).max(90)), lng: opt(z.number().min(-180).max(180)),
  label: opt(s(200).describe('Human-readable endpoint label for display')),
  localityId: opt(s()), adminAreaId: opt(s()), landmarkId: opt(s()),
  geoFollowId: opt(s().describe('A saved-location id from get_saved_locations')),
});

const tool = (d: McpToolDef) => d;

export const MCP_TOOLS: McpToolDef[] = [
  /* ------------------------------ INTELLIGENCE ------------------------------ */
  tool({
    name: 'search_reports', action: 'intel.search_reports',
    description: 'Search OUR INTEL intelligence reports by keywords, geography, category, date range and verification status. Returns a cursor-paginated page.',
    inputSchema: { q: opt(s(300)), ...SEARCH_FILTERS, ...EXEC },
  }),
  tool({
    name: 'list_categories', action: 'intel.list_categories',
    description: 'The active report taxonomy — categories and subcategories. ALWAYS classify against these ids before prepare_report; never invent a category.',
    inputSchema: { ...EXEC },
  }),
  tool({
    name: 'get_report', action: 'intel.get_report',
    description: 'Retrieve one report by id or public reference (e.g. OI-DEMO-0039) — full body, geography, verification state.',
    inputSchema: { reportId: s(), ...EXEC },
  }),
  tool({
    name: 'search_incidents', action: 'intel.search_incidents',
    description: 'List incidents (cursor-paginated) — grouped report clusters with lifecycle status.',
    inputSchema: { cursor: opt(z.string().max(100)), limit: lim, ...EXEC },
  }),
  tool({
    name: 'get_incident', action: 'intel.get_incident',
    description: 'Retrieve one incident by id.',
    inputSchema: { incidentId: s(), ...EXEC },
  }),
  tool({
    name: 'research_location', action: 'intel.nearby',
    description: 'Research a location — reports around a point (lat/lng) or named place (localityId/adminAreaId) within a discovery ring. mode CUSTOM takes radius in km (2-500).',
    inputSchema: {
      lat: opt(z.number().min(-90).max(90)), lng: opt(z.number().min(-180).max(180)),
      localityId: opt(s()), adminAreaId: opt(s()),
      mode: opt(z.enum(['AROUND', 'NEIGHBOURHOOD', 'CITY', 'REGION', 'CUSTOM'])),
      radius: opt(z.number().min(2).max(500)), categoryId: opt(s()), ...EXEC,
    },
  }),
  tool({
    name: 'research_topic', action: 'intel.research_topic',
    description: 'Deep-dive a topic — keyword search with temporal and verification filters. Use for background research before briefing the user.',
    inputSchema: { q: s(300), ...SEARCH_FILTERS, ...EXEC },
  }),
  tool({
    name: 'get_verification_status', action: 'intel.verification_info',
    description: 'Verification state of a report — status (UNVERIFIED / CORROBORATED / VERIFIED / DISPUTED / FALSE_OR_RETRACTED), confirmation tally and escalation state. Platform-confirmed means VERIFIED; CORROBORATED means independent community confirmations.',
    inputSchema: { reportId: s(), ...EXEC },
  }),
  tool({
    name: 'find_related_reports', action: 'intel.related_reports',
    description: 'Find reports related to a given report — same category and geography.',
    inputSchema: { reportId: s(), limit: lim, ...EXEC },
  }),
  tool({
    name: 'find_reports_needing_corroboration', action: 'verification.corroboration_queue',
    description: 'Published reports still UNVERIFIED — the corroboration queue. Use before submit_observation or attach_report_evidence to target reports that need independent confirmation.',
    inputSchema: {
      countryId: opt(s()), adminAreaId: opt(s()), localityId: opt(s()),
      categoryId: opt(s()), cursor: opt(z.string().max(100)), limit: lim, ...EXEC,
    },
  }),

  /* ------------------------------ COMMUNITY ------------------------------ */
  tool({
    name: 'like_report', action: 'community.like',
    description: 'React to a report — default UPVOTE; also SUPPORT, INSIGHTFUL, URGENT.',
    inputSchema: {
      reportId: s(),
      kind: opt(z.enum(['UPVOTE', 'SUPPORT', 'INSIGHTFUL', 'URGENT'])), ...EXEC,
    },
  }),
  tool({
    name: 'unlike_report', action: 'community.unlike',
    description: 'Remove a reaction from a report.',
    inputSchema: {
      reportId: s(),
      kind: opt(z.enum(['UPVOTE', 'SUPPORT', 'INSIGHTFUL', 'URGENT'])), ...EXEC,
    },
  }),
  tool({
    name: 'bookmark_report', action: 'community.bookmark',
    description: 'Bookmark a report for the user.',
    inputSchema: { reportId: s(), ...EXEC },
  }),
  tool({
    name: 'remove_bookmark', action: 'community.unbookmark',
    description: 'Remove a report bookmark.',
    inputSchema: { reportId: s(), ...EXEC },
  }),
  tool({
    name: 'follow_location', action: 'community.follow_location',
    description: 'Follow a geography for the user — COUNTRY, ADMIN_AREA, LOCALITY or LANDMARK.',
    inputSchema: { ...GEO, ...EXEC },
  }),
  tool({
    name: 'follow_topic', action: 'community.follow_topic',
    description: 'Follow a report category (optionally narrowed to a subcategory) for the user.',
    inputSchema: {
      categoryId: s(), subcategoryId: opt(s()),
      frequency: opt(z.enum(['INSTANT', 'DIGEST', 'MUTED'])), ...EXEC,
    },
  }),
  tool({
    name: 'create_comment', action: 'community.comment',
    description: 'Post a comment on a report. Approval-gated — the user confirms before it posts.',
    inputSchema: { reportId: s(), body: s(4000), ...EXEC },
  }),
  tool({
    name: 'reply_to_comment', action: 'community.reply',
    description: 'Reply to an existing comment on a report. Approval-gated.',
    inputSchema: { reportId: s(), parentId: s(), body: s(4000), ...EXEC },
  }),

  /* ------------------------------ REPORTING ------------------------------ */
  tool({
    name: 'prepare_report', action: 'reporting.create_draft',
    description: 'Create a report DRAFT — nothing is published. Use to gather details first; ask the user for missing fields (title, location, category), show them the draft, then call submit_report after they confirm. Approval-gated.',
    inputSchema: { ...DRAFT, ...EXEC },
  }),
  tool({
    name: 'check_duplicate_reports', action: 'reporting.check_duplicates',
    description: 'Check for existing reports matching a description before preparing a new one — ALWAYS run this before prepare_report.',
    inputSchema: { q: s(300), ...SEARCH_FILTERS, ...EXEC },
  }),
  tool({
    name: 'attach_report_evidence', action: 'reporting.attach_evidence',
    description: 'Attach evidence (link or uploaded file reference) to a report. kind: IMAGE|VIDEO|AUDIO|DOCUMENT. Approval-gated.',
    inputSchema: {
      reportId: s(), kind: z.enum(['IMAGE', 'VIDEO', 'AUDIO', 'DOCUMENT']),
      url: s(2000), note: opt(s(1000)),
      storageKey: opt(s(500)), mimeType: opt(s(120)),
      byteSize: opt(z.number().min(1)), sha256: opt(s(128)),
      allowPublicView: opt(z.boolean()), ...EXEC,
    },
  }),
  tool({
    name: 'submit_report', action: 'reporting.submit',
    description: 'Publish a prepared draft as a live report. ALWAYS approval-gated — show the user the draft first and only call after they confirm.',
    inputSchema: { draftId: s(), ...EXEC },
  }),
  tool({
    name: 'update_report', action: 'reporting.update_report',
    description: 'Post a correction/update to an existing report. Always approval-gated.',
    inputSchema: { reportId: s(), reason: opt(s(500)), ...EXEC },
  }),
  tool({
    name: 'submit_observation', action: 'reporting.add_observation',
    description: 'File an observation on a report — INDEPENDENT_OBSERVER, SUPPORTING_EVIDENCE, SECONDHAND_INFORMATION or CONFLICTING_ACCOUNT (for firsthand testimony use confirm_eyewitness). Approval-gated.',
    inputSchema: {
      reportId: s(),
      type: opt(z.enum([
        'FIRSTHAND_EYEWITNESS', 'INDEPENDENT_OBSERVER', 'SUPPORTING_EVIDENCE',
        'SECONDHAND_INFORMATION', 'CONFLICTING_ACCOUNT',
      ])),
      note: opt(s(1000)), ...EXEC,
    },
  }),

  /* ------------------------------ VERIFICATION ------------------------------ */
  tool({
    name: 'assess_report', action: 'verification.assess',
    description:
      'File a LABELLED AI-assisted assessment of a report — your analysis, ' +
      'contradictions found, missing information, related reports and source ' +
      'leads. It is recorded as AI-assisted and can never change verification ' +
      'status. stance CONTRADICTS queues a human review.',
    inputSchema: {
      reportId: s(),
      summary: s(4000).describe('Your analysis — ≥40 chars, evidence-based, no invented claims'),
      stance: opt(z.enum(['SUPPORTS', 'CONTRADICTS', 'INCONCLUSIVE', 'NEEDS_INFO'])),
      contradictions: opt(z.array(s(500)).max(10)),
      missingInfo: opt(z.array(s(500)).max(10)),
      relatedReportIds: opt(z.array(s(40)).max(10)),
      sourceHints: opt(z.array(s(500)).max(10)),
      ...EXEC,
    },
  }),
  tool({
    name: 'list_assessments', action: 'verification.assessments',
    description: 'List the labelled AI-assisted assessments filed on a report — yours and other agents\'.',
    inputSchema: { reportId: s(), ...EXEC },
  }),
  tool({
    name: 'register_independent_source', action: 'verification.register_source',
    description:
      'File an independent source under a report — url, publisher, publication ' +
      'date, the relevant excerpt and how it relates (SUPPORTS/CONTRADICTS/CONTEXT). ' +
      'Deduped per report by normalized url. A supporting source NEVER verifies ' +
      'a report. CONTRADICTS queues a human dispute review. Approval-gated.',
    inputSchema: {
      reportId: s(), url: s(2000), publisher: s(200),
      excerpt: s(2000).describe('The relevant information the source contributes — ≥20 chars'),
      publishedAt: opt(z.string().max(40).describe('ISO date the source was published')),
      relationship: opt(z.enum(['SUPPORTS', 'CONTRADICTS', 'CONTEXT'])),
      ...EXEC,
    },
  }),
  tool({
    name: 'list_independent_sources', action: 'verification.sources',
    description: 'List independent sources filed under a report — with provenance (human-filed vs agent-filed).',
    inputSchema: { reportId: s(), ...EXEC },
  }),
  tool({
    name: 'confirm_eyewitness', action: 'verification.confirm_eyewitness',
    description:
      'Confirm the USER personally witnessed the reported event. Requires their ' +
      'own firsthand statement verbatim (≥40 chars) — NEVER compose testimony ' +
      'for them or infer it from their location. Approval-gated; the user ' +
      'explicitly confirms the exact statement filed.',
    inputSchema: {
      reportId: s(),
      statement: s(1000).describe('The user\'s own eyewitness testimony, verbatim — ≥40 chars'),
      ...EXEC,
    },
  }),
  tool({
    name: 'request_corroboration', action: 'verification.request_corroboration',
    description: 'Flag a published UNVERIFIED report as actively seeking community corroboration. Approval-gated.',
    inputSchema: { reportId: s(), ...EXEC },
  }),
  tool({
    name: 'get_verification_history', action: 'verification.history',
    description:
      'The full verification audit trail for a report — official decisions ' +
      '(the only status transitions), human reviews, confirmations with agent ' +
      'provenance, independent sources and labelled AI assessments.',
    inputSchema: { reportId: s(), ...EXEC },
  }),

  /* ------------------------------ PERSONAL ------------------------------ */
  tool({
    name: 'get_saved_locations', action: 'personal.saved_locations',
    description: 'List the user\'s saved locations and area follows.',
    inputSchema: { ...EXEC },
  }),
  tool({
    name: 'save_location', action: 'personal.save_location',
    description: 'Save a location for the user (creates a geo follow).',
    inputSchema: { ...GEO, ...EXEC },
  }),
  tool({
    name: 'create_intelligence_collection', action: 'personal.create_collection',
    description: 'Create a private intelligence collection for the user — SAVED, CUSTOM or WATCH kind.',
    inputSchema: {
      name: s(120), isPrivate: opt(z.boolean()),
      kind: opt(z.enum(['SAVED', 'CUSTOM', 'WATCH'])), ...EXEC,
    },
  }),
  tool({
    name: 'get_collection', action: 'personal.get_collection',
    description: 'Collection detail — items with report cards, members, auto-refresh config and provenance.',
    inputSchema: { collectionId: s(), ...EXEC },
  }),
  tool({
    name: 'collection_add_reports', action: 'personal.collection_add_items',
    description:
      'Bulk-add reports to a collection (max 50 report ids or public refs). ' +
      'Duplicates are deduped; non-public reports are skipped — they can never ' +
      'join a collection. To build a set: search_reports first, then add the ' +
      'relevant ids here.',
    inputSchema: {
      collectionId: s(),
      reportIds: z.array(s()).min(1).max(50),
      ...EXEC,
    },
  }),
  tool({
    name: 'collection_remove_report', action: 'personal.collection_remove_item',
    description: 'Remove a report from a collection.',
    inputSchema: { collectionId: s(), reportId: s(), ...EXEC },
  }),
  tool({
    name: 'configure_collection_refresh', action: 'personal.collection_configure',
    description:
      'Set ongoing auto-updates for a collection — the server re-runs the saved ' +
      'search spec on the given interval and adds new matching reports ' +
      '(stamped scheduled-provenance). Pass refresh:null to disable.',
    inputSchema: {
      collectionId: s(),
      refresh: z.object({
        q: opt(s(200)), categoryId: opt(s()), subcategoryId: opt(s()),
        countryId: opt(s()), adminAreaId: opt(s()), localityId: opt(s()),
        verification: opt(s(32)), incidentStatus: opt(s(32)),
        intervalMin: z.number().int().min(15).max(10080).describe('15 min … 7 days'),
        maxItems: opt(z.number().int().min(1).max(50)),
      }).nullable(),
      ...EXEC,
    },
  }),
  tool({
    name: 'share_collection', action: 'personal.collection_share',
    description:
      'Grant another user access to a collection — role VIEWER (read) or ' +
      'EDITOR (add/remove items). Approval-gated: the user confirms sharing.',
    inputSchema: {
      collectionId: s(), handle: s(64),
      role: opt(z.enum(['VIEWER', 'EDITOR'])), ...EXEC,
    },
  }),
  tool({
    name: 'collection_history', action: 'personal.collection_events',
    description: 'Activity history for a collection — creates, item adds/removes, member changes, refresh runs.',
    inputSchema: { collectionId: s(), cursor: opt(z.string().max(100)), limit: lim, ...EXEC },
  }),
  tool({
    name: 'list_memory', action: 'personal.memory_list',
    description:
      'Read the user\'s personal intel memory — saved routes, places, ' +
      'topics, channel + monitoring prefs. Entries carrying precise ' +
      'coordinates are withheld unless the user separately granted ' +
      'memory:precise. Every read is logged for the user.',
    inputSchema: {
      kind: opt(z.enum(['ROUTE','LOCATION','AREA','TOPIC','CHANNEL','MONITORING','NOTE'])),
      ...EXEC,
    },
  }),
  tool({
    name: 'remember', action: 'personal.memory_remember',
    description:
      'Store an authorized personal-intel fact — "Remember that I commute ' +
      'between Lekki and VI" → kind ROUTE, data {origin:{label},destination:' +
      '{label}}. With coordinates the entry becomes a saved route corridor ' +
      '(needs memory:precise). Sensitive personal characteristics ' +
      '(health/religion/ethnicity/politics/orientation) are refused.',
    inputSchema: {
      kind: z.enum(['ROUTE','LOCATION','AREA','TOPIC','CHANNEL','MONITORING','NOTE']),
      text: s(500),
      data: opt(z.record(z.string(), z.unknown())),
      sourceInstruction: opt(s(500)),
      ...EXEC,
    },
  }),
  tool({
    name: 'update_memory', action: 'personal.memory_update',
    description: 'Edit a memory entry — corrected text, updated structured data, or a kind change.',
    inputSchema: {
      memoryId: s(),
      kind: opt(z.enum(['ROUTE','LOCATION','AREA','TOPIC','CHANNEL','MONITORING','NOTE'])),
      text: opt(s(500)),
      data: opt(z.record(z.string(), z.unknown())),
      ...EXEC,
    },
  }),
  tool({
    name: 'forget_memory', action: 'personal.memory_forget',
    description: 'Delete a memory entry. Approval-gated — the user confirms.',
    inputSchema: { memoryId: s(), ...EXEC },
  }),
  tool({
    name: 'open_collaboration', action: 'collab.create',
    description:
      'Open a multi-agent collaboration on an objective — you become the ' +
      'coordinator. participants = agent ids of other agents the user ' +
      'connected with collab:participate. Then use delegate_task to hand ' +
      'out bounded sub-tasks; each agent works under its own permissions.',
    inputSchema: {
      objective: s(500),
      context: opt(z.record(z.string(), z.unknown())),
      participants: opt(z.array(s(40)).max(20)),
      ...EXEC,
    },
  }),
  tool({
    name: 'list_collaborations', action: 'collab.list',
    description: 'Collaborations this connection participates in.',
    inputSchema: { cursor: opt(z.string().max(100)), limit: lim, ...EXEC },
  }),
  tool({
    name: 'get_collaboration', action: 'collab.get',
    description: 'Collaboration detail — participants, sub-tasks, statuses and results.',
    inputSchema: { collabId: s(), ...EXEC },
  }),
  tool({
    name: 'delegate_task', action: 'collab.delegate',
    description:
      'Hand a bounded sub-task to another participating agent — "search ' +
      'geographically related reports", "find public sources". Circular ' +
      'delegation and runaway chains are blocked server-side.',
    inputSchema: {
      collabId: s(), toAgentId: s(), title: s(200),
      input: opt(z.record(z.string(), z.unknown())),
      parentTaskId: opt(s()), ...EXEC,
    },
  }),
  tool({
    name: 'my_collab_tasks', action: 'collab.tasks',
    description: 'Sub-tasks assigned to you across collaborations — the work queue.',
    inputSchema: {
      status: opt(z.enum(['PENDING','ACCEPTED','DECLINED','RUNNING','DONE','FAILED','CANCELLED'])),
      ...EXEC,
    },
  }),
  tool({
    name: 'respond_collab_task', action: 'collab.respond',
    description: 'Accept or decline an assigned sub-task.',
    inputSchema: {
      taskId: s(), accept: z.boolean(), note: opt(s(500)), ...EXEC,
    },
  }),
  tool({
    name: 'report_collab_task', action: 'collab.report',
    description:
      'Report a sub-task result — structured findings plus a note to the ' +
      'delegator. failed:true + error reports a failure honestly.',
    inputSchema: {
      taskId: s(),
      result: opt(z.record(z.string(), z.unknown())),
      note: opt(s(2000)),
      failed: opt(z.boolean()), error: opt(s(500)),
      ...EXEC,
    },
  }),
  tool({
    name: 'collab_say', action: 'collab.message',
    description: 'Agent-to-agent message inside a collaboration — broadcast or directed.',
    inputSchema: {
      collabId: s(),
      kind: opt(z.enum(['BROADCAST','TASK_UPDATE','RESULT','QUERY','SUMMARY'])),
      body: s(2000), taskId: opt(s()), toConnectionId: opt(s()), ...EXEC,
    },
  }),
  tool({
    name: 'consolidate_collaboration', action: 'collab.consolidate',
    description:
      'Coordinator only — aggregate results into the collab summary and ' +
      'close it. All open sub-tasks must be resolved first.',
    inputSchema: {
      collabId: s(),
      summary: opt(z.record(z.string(), z.unknown())),
      note: opt(s(2000)), failed: opt(z.boolean()), ...EXEC,
    },
  }),
  tool({
    name: 'analyze_route', action: 'routes.analyze',
    description:
      'Route intelligence — "what\'s happening along my journey". Computes the ' +
      'route (road geometry when a routing engine is configured, honest ' +
      'straight-line estimate otherwise — NEVER claim live traffic), sweeps ' +
      'the corridor for reports, and returns findings classified by distance, ' +
      'kind (flooding/closure/protest/accident/security/infrastructure/other), ' +
      'severity, and verification state (VERIFIED / CORROBORATED / UNVERIFIED / ' +
      'RESOLVED / OUTDATED / CONFLICTING) plus a disruption summary and ' +
      'alternatives. Pass routeId OR origin+destination.',
    inputSchema: {
      routeId: opt(s().describe('A saved route from get_saved_routes')),
      origin: opt(ROUTE_ENDPOINT), destination: opt(ROUTE_ENDPOINT),
      corridorKm: opt(z.number().min(0.5).max(15).describe('Corridor half-width — default per user setting')),
      categoryKeys: opt(z.array(s(40)).max(12).describe('Filter to these category keys')),
      includeStale: opt(z.boolean().describe('Include reports past their freshness window')),
      ...EXEC,
    },
  }),
  tool({
    name: 'get_saved_routes', action: 'routes.saved',
    description: 'List the user\'s saved route corridors — pass one\'s routeId to analyze_route for one-shot re-checks.',
    inputSchema: { ...EXEC },
  }),
  tool({
    name: 'save_route', action: 'routes.save',
    description:
      'Save a route corridor between two endpoints for re-checks and ' +
      'monitoring. Approval-gated — the user confirms the stored endpoints.',
    inputSchema: {
      name: s(120), originLabel: opt(s(200)), destLabel: opt(s(200)),
      originLat: z.number().min(-90).max(90), originLng: z.number().min(-180).max(180),
      destLat: z.number().min(-90).max(90), destLng: z.number().min(-180).max(180),
      corridorKm: opt(z.number().min(0.5).max(15)), ...EXEC,
    },
  }),
  tool({
    name: 'delete_route', action: 'routes.delete',
    description: 'Delete one of the user\'s saved route corridors. Approval-gated.',
    inputSchema: { routeId: s(), ...EXEC },
  }),
  tool({
    name: 'create_routine', action: 'personal.create_routine',
    description:
      'Create a standing intelligence routine the SERVER runs on a schedule ' +
      '(works while the user is offline): route_monitor (corridor disruption ' +
      'alerts), neighbourhood_watch (significant new reports in an area), ' +
      'topic_monitor (new reports matching q/categoryKey), report_watch ' +
      '(verification/status/resolution transitions on one report), ' +
      'corroboration_scout (UNVERIFIED reports near saved places), digest ' +
      '(daily rollup near saved places). Approval-gated — the user confirms ' +
      'the standing watch.',
    inputSchema: {
      routineKind: z.enum(['route_monitor', 'neighbourhood_watch', 'topic_monitor', 'report_watch', 'corroboration_scout', 'digest']),
      name: opt(s(120)),
      payload: z.record(z.string(), z.unknown()).describe(
        'Per-kind config — route_monitor:{routeId|origin,destination,corridorKm}; neighbourhood_watch:{localityId|adminAreaId|geoFollowId}; topic_monitor:{q|categoryKey|categoryId,countryId?}; report_watch:{reportId}; scout/digest:{}'),
      recurrence: z.object({
        kind: z.enum(['once', 'interval', 'daily', 'weekly']),
        everyMinutes: opt(z.number().int().min(15).max(1440)),
        hour: opt(z.number().int().min(0).max(23)), minute: opt(z.number().int().min(0).max(59)),
        weekdays: opt(z.array(z.number().int().min(0).max(6)).max(7)),
        weekday: opt(z.number().int().min(0).max(6)),
        tz: opt(s(60).describe('IANA zone, e.g. Africa/Lagos')),
      }).describe('e.g. {kind:"daily", hour:7, weekdays:[1,2,3,4,5], tz:"Africa/Lagos"} — weekday 0=Sunday'),
      notify: opt(z.object({
        frequency: opt(z.enum(['INSTANT', 'DIGEST', 'MUTED'])),
        minDisruption: opt(z.enum(['MINOR', 'SIGNIFICANT', 'SEVERE'])),
        cooldownMinutes: opt(z.number().int().min(0).max(1440)),
      })),
      ...EXEC,
    },
  }),
  tool({
    name: 'list_routines', action: 'personal.list_routines',
    description: 'List the routines this agent created on the connection — status, schedule, last result.',
    inputSchema: { ...EXEC },
  }),
  tool({
    name: 'update_routine', action: 'personal.update_routine',
    description: 'Pause, resume or edit a routine — name, payload, schedule, notification preference. Approval-gated.',
    inputSchema: {
      routineId: s(),
      op: z.enum(['pause', 'resume', 'edit']),
      name: opt(s(120)),
      payload: opt(z.record(z.string(), z.unknown())),
      recurrence: opt(z.object({
        kind: z.enum(['once', 'interval', 'daily', 'weekly']),
        everyMinutes: opt(z.number().int().min(15).max(1440)),
        hour: opt(z.number().int().min(0).max(23)), minute: opt(z.number().int().min(0).max(59)),
        weekdays: opt(z.array(z.number().int().min(0).max(6)).max(7)),
        weekday: opt(z.number().int().min(0).max(6)), tz: opt(s(60)),
      })),
      notify: opt(z.object({
        frequency: opt(z.enum(['INSTANT', 'DIGEST', 'MUTED'])),
        minDisruption: opt(z.enum(['MINOR', 'SIGNIFICANT', 'SEVERE'])),
        cooldownMinutes: opt(z.number().int().min(0).max(1440)),
      })),
      ...EXEC,
    },
  }),
  tool({
    name: 'delete_routine', action: 'personal.delete_routine',
    description: 'Delete a standing routine. Approval-gated.',
    inputSchema: { routineId: s(), ...EXEC },
  }),
  tool({
    name: 'get_routine_history', action: 'personal.routine_history',
    description: 'Execution history for a routine — the last 50 runs (status, findings, notices sent, errors).',
    inputSchema: { routineId: s(), ...EXEC },
  }),
  tool({
    name: 'monitor_route', action: 'personal.route_monitor',
    fixedInput: { taskType: 'monitor.route' },
    description: 'Create a route-monitoring task — watches an area/corridor and alerts on new reports. Approval-gated.',
    inputSchema: {
      payload: z.record(z.string(), z.unknown()).describe(
        'Route definition — e.g. {waypoints:[{lat,lng}...], radiusKm, categoryId}'),
      scheduledAt: opt(z.string().max(40)), ...EXEC,
    },
  }),
  tool({
    name: 'monitor_location', action: 'personal.route_monitor',
    fixedInput: { taskType: 'monitor.area' },
    description: 'Create a location-monitoring task — watches an admin area/locality for new reports. Approval-gated.',
    inputSchema: {
      payload: z.record(z.string(), z.unknown()).describe(
        'Location watch — e.g. {targetType:"ADMIN_AREA", targetId, categoryId}'),
      scheduledAt: opt(z.string().max(40)), ...EXEC,
    },
  }),
  tool({
    name: 'get_agent_tasks', action: 'personal.list_tasks',
    description: 'List this agent\'s background tasks on the connection — QUEUED/RUNNING/COMPLETED/FAILED/CANCELLED.',
    inputSchema: {
      status: opt(z.enum(['QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED'])), ...EXEC,
    },
  }),
  tool({
    name: 'cancel_agent_task', action: 'personal.cancel_task',
    description: 'Cancel a queued task owned by the user.',
    inputSchema: { taskId: s(), ...EXEC },
  }),

  /* ------------------------------ WEBHOOKS (developer) ------------------------------ */
  tool({
    name: 'register_webhook', action: 'webhooks.register',
    description:
      'Register a push endpoint for platform events — replaces polling. ' +
      'Deliveries are HMAC-signed (X-OI-Signature t,v1) and retried with backoff. ' +
      'HTTPS endpoints only; location.* subscriptions need a geographic filter; ' +
      'precise:true payloads need the locations:precise grant. Approval-gated — the signing secret returns ONCE.',
    inputSchema: {
      endpointUrl: s(2048).describe('HTTPS POST endpoint receiving deliveries'),
      events: z.array(s(60)).describe(
        'Subscriptions: report.created|updated|status_changed|verified|resolved|needs_corroboration, ' +
        'incident.created|updated|resolved, location.alert|incident_detected, ' +
        'agent.connected|disconnected|permission_changed|authorization_expiring|task_completed|task_failed'),
      filters: opt(z.object({
        countryIds: opt(z.array(s(40)).max(50)),
        adminAreaIds: opt(z.array(s(40)).max(50)),
        localityIds: opt(z.array(s(40)).max(50)),
        landmarkIds: opt(z.array(s(40)).max(50)),
        categoryKeys: opt(z.array(s(60)).max(50)),
        q: opt(s(100).describe('Keyword filter on title/excerpt')),
      }).describe('Geo/topic filter — location.* events REQUIRE at least one geo key')),
      precise: opt(z.boolean().describe('Include report coordinates — requires locations:precise grant')),
      ...EXEC,
    },
  }),
  tool({
    name: 'list_webhooks', action: 'webhooks.list',
    description: 'List this connection\'s webhook subscriptions — status, events, filters, failure count.',
    inputSchema: { ...EXEC },
  }),
  tool({
    name: 'update_webhook', action: 'webhooks.update',
    description: 'Update a webhook — events, filters, endpoint, precise flag, or status ACTIVE/DISABLED. Approval-gated.',
    inputSchema: {
      webhookId: s(),
      endpointUrl: opt(s(2048)),
      events: opt(z.array(s(60))),
      filters: opt(z.object({
        countryIds: opt(z.array(s(40)).max(50)),
        adminAreaIds: opt(z.array(s(40)).max(50)),
        localityIds: opt(z.array(s(40)).max(50)),
        landmarkIds: opt(z.array(s(40)).max(50)),
        categoryKeys: opt(z.array(s(60)).max(50)),
        q: opt(s(100)),
      })),
      precise: opt(z.boolean()),
      status: opt(z.enum(['ACTIVE', 'DISABLED'])),
      ...EXEC,
    },
  }),
  tool({
    name: 'delete_webhook', action: 'webhooks.delete',
    description: 'Remove a webhook subscription and its delivery history. Approval-gated.',
    inputSchema: { webhookId: s(), ...EXEC },
  }),
  tool({
    name: 'webhook_deliveries', action: 'webhooks.deliveries',
    description: 'Delivery history for a webhook — status (QUEUED/DELIVERED/RETRYING/FAILED), attempts, response codes, errors, next retry.',
    inputSchema: { webhookId: s(), limit: opt(z.number().int().min(1).max(200)), ...EXEC },
  }),
  tool({
    name: 'test_webhook', action: 'webhooks.test',
    description: 'Queue a signed test delivery — proves endpoint reachability + signature handling. Approval-gated.',
    inputSchema: { webhookId: s(), ...EXEC },
  }),

  /* ------------------------------ ACCOUNT (native) ------------------------------ */
  tool({
    name: 'get_connection_status', action: null,
    description: 'This connection\'s state — agent identity, delegating user, grant status, authorized scopes, expiry. Start here to learn what you are allowed to do.',
    inputSchema: {},
  }),
  tool({
    name: 'get_agent_permissions', action: null,
    description: 'The permission rows on this connection — key, level, approval flag, enabled. The authoritative answer to "what may I do".',
    inputSchema: {},
  }),
  tool({
    name: 'get_agent_activity', action: null,
    description: 'Recent activity on this connection — your own execution ledger (last 25 rows).',
    inputSchema: {},
  }),
];

export const MCP_TOOL_BY_NAME = new Map(MCP_TOOLS.map((t) => [t.name, t]));
