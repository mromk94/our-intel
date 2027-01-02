'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button, useToast } from '@our-intel/ui';
import { getToken } from '../../../../lib/api';

/**
 * CONNECT-13 — interactive developer documentation. Curated, accurate to
 * the shipped API surface: auth, OAuth, device flow, REST, MCP, tools,
 * permissions, errors, webhooks, rate limits, examples, SDK prep.
 */

const API_BASE =
  (typeof process !== 'undefined' && process.env.NEXT_PUBLIC_API_URL) ||
  'http://localhost:3001/api';

interface DocSection { id: string; title: string; }

const SECTIONS: DocSection[] = [
  { id: 'quickstart', title: 'Quickstart' },
  { id: 'authentication', title: 'Authentication' },
  { id: 'oauth', title: 'OAuth 2.0' },
  { id: 'device', title: 'Device authorization' },
  { id: 'rest', title: 'REST API' },
  { id: 'mcp', title: 'MCP server' },
  { id: 'tools', title: 'Agent tools' },
  { id: 'permissions', title: 'Permissions' },
  { id: 'errors', title: 'Errors' },
  { id: 'webhooks', title: 'Webhooks' },
  { id: 'rate-limits', title: 'Rate limits' },
  { id: 'examples', title: 'Example integrations' },
  { id: 'sdks', title: 'SDK preparation' },
];

function Code({ title, children }: { title?: string; children: string }) {
  const { toast } = useToast();
  return (
    <div style={{ margin: '10px 0' }}>
      {title ? <p className="oi-caption"><b>{title}</b></p> : null}
      <div style={{ position: 'relative' }}>
        <pre style={{
          padding: 14, borderRadius: 8, overflowX: 'auto', fontSize: 12.5,
          background: 'var(--oi-glass-solid-primary, #14161c)',
          border: '1px solid var(--oi-glass-border, #2a2e38)', lineHeight: 1.55,
        }}>{children}</pre>
        <Button
          variant="ghost"
          style={{ position: 'absolute', top: 6, right: 6 }}
          onClick={() => { void navigator.clipboard?.writeText(children); toast('Copied'); }}
        >
          Copy
        </Button>
      </div>
    </div>
  );
}

function H3({ id, children }: { id?: string; children: React.ReactNode }) {
  return <h3 id={id} style={{ marginTop: 22, scrollMarginTop: 80 }}>{children}</h3>;
}

export default function DeveloperDocsPage() {
  const [active, setActive] = useState('quickstart');
  const [authed, setAuthed] = useState(false);
  useEffect(() => { setAuthed(Boolean(getToken())); }, []);
  useEffect(() => {
    const onScroll = () => {
      let current = SECTIONS[0].id;
      for (const s of SECTIONS) {
        const el = document.getElementById(s.id);
        if (el && el.getBoundingClientRect().top < 120) current = s.id;
      }
      setActive(current);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <div className="oi-page">
      <header className="oi-page__head">
        <p className="oi-overline">BUILD WITH OUR INTEL</p>
        <h1>API documentation</h1>
        <p className="oi-text-secondary">
          Everything an external agent needs to integrate: credentials, OAuth,
          the REST and MCP surfaces, permissions, webhooks and limits.{' '}
          <Link href="/developers"><b>← Back to the portal</b></Link>
        </p>
      </header>

      <style>{`
        .oi-devdocs__grid { display: grid; grid-template-columns: 200px 1fr; gap: 18px; align-items: start; }
        .oi-devdocs__nav { position: sticky; top: 16px; display: grid; gap: 2px; font-size: 13px; }
        @media (max-width: 860px) {
          .oi-devdocs__grid { grid-template-columns: 1fr; }
          .oi-devdocs__nav { position: static; display: flex; flex-wrap: wrap; gap: 4px; }
        }
      `}</style>
      <div className="oi-devdocs__grid">
        <nav className="oi-devdocs__nav">
          {SECTIONS.map((s) => (
            <a key={s.id} href={`#${s.id}`}
              style={{
                padding: '5px 10px', borderRadius: 6, textDecoration: 'none',
                color: active === s.id ? 'var(--oi-accent, #6ea8fe)' : 'var(--oi-text-secondary)',
                background: active === s.id ? 'var(--oi-glass-bg-secondary, #1c202a)' : 'transparent',
                fontWeight: active === s.id ? 600 : 400,
              }}>
              {s.title}
            </a>
          ))}
        </nav>

        <div style={{ minWidth: 0 }}>

          {/* ---------------- QUICKSTART ---------------- */}
          <section id="quickstart" className="oi-card oi-conn__section">
            <h2 style={{ marginTop: 0 }}>Quickstart</h2>
            <ol className="oi-text-secondary" style={{ lineHeight: 1.7 }}>
              <li>Register a developer profile and application in the <Link href="/developers"><b>portal</b></Link>.</li>
              <li>Register an agent — you get a public <code>agt_…</code> client id; mint a secret for confidential flows.</li>
              <li>A user authorizes your agent (OAuth consent, device flow, or first-party connect) → you receive <code>oi_at_…</code> + <code>oi_rt_…</code>.</li>
              <li>Call the agent plane with <code>Authorization: Bearer oi_at_…</code>, or plug the same token into the MCP endpoint.</li>
            </ol>
            <Code title="Smoke test — whoami">{`curl ${API_BASE}/v1/agent/me \\
  -H "Authorization: Bearer oi_at_…"`}</Code>
            {!authed ? (
              <p className="oi-caption oi-text-secondary">
                You are not signed in — the portal needs a session; the API needs agent tokens.
              </p>
            ) : null}
          </section>

          {/* ---------------- AUTH ---------------- */}
          <section id="authentication" className="oi-card oi-conn__section" style={{ marginTop: 16 }}>
            <h2 style={{ marginTop: 0 }}>Authentication</h2>
            <p className="oi-text-secondary">
              Three credential families — each identified by its token prefix, all
              stored server-side as sha256 only:
            </p>
            <ul className="oi-text-secondary" style={{ lineHeight: 1.7 }}>
              <li><code>oi_at_…</code> — <b>access token</b> (1h). Presented as <code>Bearer</code> on every agent-plane call. Delegated — it acts under the user's grant, never as the user.</li>
              <li><code>oi_rt_…</code> — <b>refresh token</b> (30d). Exchanged at <code>POST /v1/oauth/token</code> for a new pair. Rotating: a reused refresh token revokes the whole family (theft detection).</li>
              <li><code>oi_sk_…</code> — <b>client secret</b> for confidential clients (shown once at mint). Development apps mint <code>oi_sk_dev_…</code>.</li>
              <li><code>agt_…</code> — the public <b>client id</b>. Safe to log and embed.</li>
            </ul>
            <p className="oi-text-secondary">
              The session plane and the agent plane are disjoint by token shape —
              user sessions never authenticate agent calls and vice versa.
            </p>
          </section>

          {/* ---------------- OAUTH ---------------- */}
          <section id="oauth" className="oi-card oi-conn__section" style={{ marginTop: 16 }}>
            <h2 style={{ marginTop: 0 }}>OAuth 2.0</h2>
            <p className="oi-text-secondary">
              Authorization Code + PKCE. The user sees a consent screen listing
              every requested scope; approving creates the grant and issues a
              single-use code.
            </p>
            <Code title="1. Send the user to consent">{`GET ${API_BASE}/v1/connect/oauth/authorize?
    client_id=agt_…
    &redirect_uri=https://your.app/callback
    &scope=intel:search routes:analyze
    &state=<opaque>
    &code_challenge=<BASE64URL(SHA256(verifier))>
    &code_challenge_method=S256`}</Code>
            <Code title="2. Exchange the code">{`curl -X POST ${API_BASE}/v1/oauth/token \\
  -H "Content-Type: application/json" \\
  -d '{
    "grant_type": "authorization_code",
    "client_id": "agt_…",
    "client_secret": "oi_sk_…",
    "code": "<code>",
    "redirect_uri": "https://your.app/callback",
    "code_verifier": "<verifier>"
  }'
# → { "access_token": "oi_at_…", "refresh_token": "oi_rt_…",
#     "token_type": "Bearer", "expires_in": 3600 }`}</Code>
            <Code title="3. Refresh">{`curl -X POST ${API_BASE}/v1/oauth/token \\
  -H "Content-Type: application/json" \\
  -d '{
    "grant_type": "refresh_token",
    "client_id": "agt_…",
    "client_secret": "oi_sk_…",
    "refresh_token": "oi_rt_…"
  }'`}</Code>
            <ul className="oi-text-secondary" style={{ lineHeight: 1.7 }}>
              <li>Redirect URIs are an <b>exact-match allowlist</b> — no wildcards. Register them in the portal; attached apps enforce their ceiling.</li>
              <li>A wrong <code>code_verifier</code> consumes the code — no brute-force retries.</li>
              <li><code>POST /v1/oauth/revoke</code> (idempotent) and <code>POST /v1/oauth/introspect</code> round out the surface.</li>
            </ul>
          </section>

          {/* ---------------- DEVICE ---------------- */}
          <section id="device" className="oi-card oi-conn__section" style={{ marginTop: 16 }}>
            <h2 style={{ marginTop: 0 }}>Device authorization (RFC 8628)</h2>
            <p className="oi-text-secondary">
              For agents without a browser — CLIs, daemons, embedded clients.
            </p>
            <Code title="1. Request a device code">{`curl -X POST ${API_BASE}/v1/oauth/device/code \\
  -H "Content-Type: application/json" \\
  -d '{ "client_id": "agt_…", "client_secret": "oi_sk_…",
        "scopes": ["intel:search"] }'
# → { "device_code": "…", "user_code": "OI-XXXX-XXXX",
#     "verification_uri": "…/connect/device",
#     "interval": 5, "expires_in": 600 }`}</Code>
            <Code title="2. Poll (respect the interval — slow_down is enforced)">{`curl -X POST ${API_BASE}/v1/oauth/token \\
  -d 'grant_type=urn:ietf:params:oauth:grant-type:device_code
       &client_id=agt_…&client_secret=oi_sk_…
       &device_code=…' \\
  -H "Content-Type: application/x-www-form-urlencoded"
# pending → { "error": "authorization_pending" }
# approved → { "access_token": "oi_at_…", … }`}</Code>
          </section>

          {/* ---------------- REST ---------------- */}
          <section id="rest" className="oi-card oi-conn__section" style={{ marginTop: 16 }}>
            <h2 style={{ marginTop: 0 }}>REST API — agent plane</h2>
            <p className="oi-text-secondary">
              All under <code>{API_BASE}/v1</code>, all <code>Bearer oi_at_…</code>:
            </p>
            <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
              <tbody>
                {[
                  ['GET', '/agent/me', 'Identity, live grant, delegating user'],
                  ['GET', '/agent/permissions', 'Granted scopes + approval flags'],
                  ['POST', '/agent/actions', 'Execute an action — THE central engine'],
                  ['GET', '/agent/actions', 'Action catalog you may call'],
                  ['GET', '/agent/actions/:id', 'Execution status + result'],
                  ['GET', '/agent/activity', 'Your execution ledger'],
                  ['POST', '/agent/tasks', 'Queue a task'],
                  ['GET', '/agent/tasks', 'Task list'],
                  ['POST', '/agent/approvals', 'Raise a human-approval request'],
                  ['GET', '/agent/approvals/:id', 'Approval status'],
                  ['GET', '/agent/webhooks', 'Registered webhooks'],
                  ['POST', '/agent/webhooks', 'Register a webhook'],
                  ['PATCH', '/agent/webhooks/:id', 'Update endpoint/events/filters'],
                  ['DELETE', '/agent/webhooks/:id', 'Cancel a subscription'],
                  ['GET', '/agent/webhooks/:id/deliveries', 'Delivery history'],
                  ['POST', '/agent/webhooks/:id/test', 'Send a signed test event'],
                  ['POST', '/agent/credentials/refresh', 'Rotate an access/refresh pair'],
                ].map(([m, p, d]) => (
                  <tr key={p} style={{ borderTop: '1px solid var(--oi-glass-border, #2a2e38)' }}>
                    <td style={{ padding: '6px 8px', width: 60 }}><code>{m}</code></td>
                    <td style={{ padding: '6px 8px' }}><code>{p}</code></td>
                    <td style={{ padding: '6px 8px' }} className="oi-text-secondary">{d}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="oi-text-secondary" style={{ marginTop: 10 }}>
              <b>Idempotency:</b> action executions accept an idempotency key —
              replays return the original execution, never double-act.
              Cursor pagination on list endpoints.
            </p>
          </section>

          {/* ---------------- MCP ---------------- */}
          <section id="mcp" className="oi-conn__section oi-card" style={{ marginTop: 16 }}>
            <h2 style={{ marginTop: 0 }}>MCP server</h2>
            <p className="oi-text-secondary">
              Streamable HTTP transport, stateless per request — any replica can
              serve any call. The MCP surface is a transport over the same action
              engine: every tool call executes under the delegated grant.
            </p>
            <Code title="Endpoint">{`POST ${API_BASE}/v1/connect/mcp
Authorization: Bearer oi_at_…
Content-Type: application/json
Accept: application/json, text/event-stream`}</Code>
            <Code title="Discover tools">{`{ "jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {} }`}</Code>
            <Code title="Call a tool">{`{ "jsonrpc": "2.0", "id": 2, "method": "tools/call",
  "params": { "name": "search_reports",
              "arguments": { "q": "flooding", "days": 2 } } }`}</Code>
            <p className="oi-text-secondary">
              Stdio-only providers can bridge through a local MCP proxy pointed at
              this endpoint — the same token works.
            </p>
          </section>

          {/* ---------------- TOOLS ---------------- */}
          <section id="tools" className="oi-card oi-conn__section" style={{ marginTop: 16 }}>
            <h2 style={{ marginTop: 0 }}>Agent tools</h2>
            <p className="oi-text-secondary">
              56 MCP tools map 1:1 onto registry actions. Highlights:
            </p>
            <ul className="oi-text-secondary" style={{ lineHeight: 1.8, fontSize: 13 }}>
              <li><code>search_reports</code> · <code>get_report</code> — intel search + detail</li>
              <li><code>analyze_route</code> · <code>list_saved_routes</code> — corridor incident analysis</li>
              <li><code>create_routine</code> · <code>list_routines</code> — persistent monitors</li>
              <li><code>register_webhook</code> · <code>test_webhook</code> · <code>webhook_deliveries</code> — event subscriptions</li>
              <li><code>request_corroboration</code> · <code>prepare_confirmation</code> — verification layer (approval-tier)</li>
              <li><code>follow_location</code> · <code>list_locations</code> — the user's authorized places</li>
            </ul>
            <p className="oi-text-secondary">
              Always call <code>tools/list</code> for the live catalog — the set
              your token sees is filtered by granted scopes.
            </p>
          </section>

          {/* ---------------- PERMISSIONS ---------------- */}
          <section id="permissions" className="oi-card oi-conn__section" style={{ marginTop: 16 }}>
            <h2 style={{ marginTop: 0 }}>Permissions</h2>
            <p className="oi-text-secondary">
              Scopes are declared at application registration, requested at
              authorization, and granted per-connection by the user. Every scope
              carries a tier:
            </p>
            <ul className="oi-text-secondary" style={{ lineHeight: 1.7 }}>
              <li><b>AUTO</b> — read/low-risk; executes immediately when granted.</li>
              <li><b>APPROVAL</b> — every call pends a human decision unless the user flags the scope auto-approve.</li>
              <li><b>RESTRICTED</b> — always human-approved, every time (publish, corroborate, webhook management).</li>
            </ul>
            <p className="oi-text-secondary">
              A denied call returns <code>SCOPE_DENIED</code> with the missing
              scope name — ask the user to grant it, don't retry. High-risk
              actions you don't need: don't request them — the consent screen
              shows everything you asked for.
            </p>
          </section>

          {/* ---------------- ERRORS ---------------- */}
          <section id="errors" className="oi-card oi-conn__section" style={{ marginTop: 16 }}>
            <h2 style={{ marginTop: 0 }}>Errors</h2>
            <Code title="Error envelope">{`{ "error": { "code": "SCOPE_DENIED",
              "message": "Grant lacks the required scope: locations:precise",
              "requestId": "…" } }`}</Code>
            <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
              <tbody>
                {[
                  ['401 UNAUTHORIZED', 'Missing/expired/revoked token'],
                  ['403 SCOPE_DENIED', 'Grant lacks the required scope'],
                  ['403 APPROVAL_REQUIRED', 'Action needs a human approval first'],
                  ['409 APPROVAL_MISMATCH', 'Replayed input differs from the approved payload'],
                  ['409 IDEMPOTENCY_CONFLICT', 'Same key, different payload'],
                  ['429 RATE_LIMITED', 'Per-connection or global cap exceeded'],
                  ['404 NOT_FOUND', 'Resource does not exist or is not yours'],
                  ['400 VALIDATION', 'Malformed input — message says which field'],
                ].map(([c, d]) => (
                  <tr key={c} style={{ borderTop: '1px solid var(--oi-glass-border, #2a2e38)' }}>
                    <td style={{ padding: '6px 8px', width: 240 }}><code>{c}</code></td>
                    <td style={{ padding: '6px 8px' }} className="oi-text-secondary">{d}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="oi-text-secondary" style={{ marginTop: 10 }}>
              The OAuth endpoints use RFC 6749 error codes instead
              (<code>invalid_grant</code>, <code>authorization_pending</code>,
              <code>slow_down</code>…).
            </p>
          </section>

          {/* ---------------- WEBHOOKS ---------------- */}
          <section id="webhooks" className="oi-card oi-conn__section" style={{ marginTop: 16 }}>
            <h2 style={{ marginTop: 0 }}>Webhooks</h2>
            <p className="oi-text-secondary">
              Subscribe to events instead of polling. Registration is
              approval-gated (<code>webhooks:manage</code>); the signing secret is
              shown once. Payloads are signed — always verify.
            </p>
            <Code title="Headers on every delivery">{`X-OI-Event: report.created
X-OI-Delivery: <delivery uuid>
X-OI-Signature: t=<unix>,v1=<hmac-sha256>`}</Code>
            <Code title="Verify (node)">{`const { createHmac } = require('crypto');
function verify(secret, signature, rawBody) {
  const t = signature.match(/t=(\\d+)/)[1];
  const v1 = signature.match(/v1=([0-9a-f]{64})/)[1];
  const expect = createHmac('sha256', secret)
    .update(t + '.' + rawBody).digest('hex');
  const fresh = Math.abs(Date.now()/1000 - Number(t)) < 300; // ±5 min — replay guard
  return fresh && expect === v1;
}`}</Code>
            <p className="oi-text-secondary">
              <b>Events:</b> report.created · report.updated · report.verified ·
              report.resolved · report.needs_corroboration · incident.created ·
              incident.updated · incident.resolved · location.alert ·
              agent.connected · agent.disconnected · agent.permission_changed ·
              agent.authorization_expiring · agent.task_completed ·
              agent.task_failed · webhook.test.
            </p>
            <p className="oi-text-secondary">
              Failed deliveries retry with exponential backoff, land in the
              delivery log (<code>webhook_deliveries</code> tool /{' '}
              <code>GET /agent/webhooks/:id/deliveries</code>), and repeated
              failures auto-disable the subscription — the owner is notified.
              Precise coordinates ship only when the subscription sets{' '}
              <code>precise</code> AND the grant holds <code>locations:precise</code>.
            </p>
          </section>

          {/* ---------------- RATE LIMITS ---------------- */}
          <section id="rate-limits" className="oi-card oi-conn__section" style={{ marginTop: 16 }}>
            <h2 style={{ marginTop: 0 }}>Rate limits</h2>
            <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
              <tbody>
                {[
                  ['Agent plane', '240 req/min', 'per connection — apps may declare lower'],
                  ['Global authed', '600 req/min', 'per delegating user — shared with their own app usage'],
                  ['Anonymous', '120 req/min', 'per IP — OAuth/device endpoints'],
                ].map(([n, l, d]) => (
                  <tr key={n} style={{ borderTop: '1px solid var(--oi-glass-border, #2a2e38)' }}>
                    <td style={{ padding: '6px 8px', width: 160 }}>{n}</td>
                    <td style={{ padding: '6px 8px', width: 120 }}><code>{l}</code></td>
                    <td style={{ padding: '6px 8px' }} className="oi-text-secondary">{d}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="oi-text-secondary" style={{ marginTop: 10 }}>
              Exceeding a cap → <code>429 RATE_LIMITED</code>. Back off to the
              next minute boundary; counters reset per rolling minute. Watch your
              consumption on the portal's analytics card.
            </p>
          </section>

          {/* ---------------- EXAMPLES ---------------- */}
          <section id="examples" className="oi-card oi-conn__section" style={{ marginTop: 16 }}>
            <h2 style={{ marginTop: 0 }}>Example integrations</h2>
            <Code title="TypeScript — corridor check + webhook receiver">{`// ask: "anything on my commute?"
const r = await fetch('${API_BASE}/v1/agent/actions', {
  method: 'POST',
  headers: { 'Authorization': 'Bearer ' + ACCESS_TOKEN,
             'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'routes.analyze',
    input: { routeId: '…' } }),
});
const { result } = await r.json();
console.log(result.disruption.level, result.findings.length);

// receiver (express) — see Webhooks for verify()
app.post('/hook', express.raw({ type: '*/*' }), (req, res) => {
  if (!verify(SECRET, req.headers['x-oi-signature'], req.body))
    return res.sendStatus(401);
  const env = JSON.parse(req.body);
  if (env.event === 'report.verified') { /* … */ }
  res.sendStatus(200);
});`}</Code>
            <Code title="Python — poll-safe event intake via webhooks">{`import hmac, hashlib, time
def verify(secret, sig_header, body: bytes) -> bool:
    t = sig_header.split('t=')[1].split(',')[0]
    v1 = sig_header.split('v1=')[1]
    expect = hmac.new(secret.encode(), f'{t}.{body.decode()}'.encode(),
                      hashlib.sha256).hexdigest()
    return abs(time.time() - int(t)) < 300 and hmac.compare_digest(expect, v1)`}</Code>
            <Code title="cURL — execute an approval-tier action">{`# 1. call → PENDING_APPROVAL with approval.id
curl -X POST ${API_BASE}/v1/agent/actions \\
  -H "Authorization: Bearer oi_at_…" -H 'Content-Type: application/json' \\
  -d '{"action":"verification.request_corroboration",
       "input":{"reportId":"OI-2027-0004"},"reason":"second source?"}'
# 2. user approves in their dashboard → re-call with approvalId`}</Code>
          </section>

          {/* ---------------- SDKS ---------------- */}
          <section id="sdks" className="oi-card oi-conn__section" style={{ marginTop: 16 }}>
            <h2 style={{ marginTop: 0 }}>SDK preparation</h2>
            <p className="oi-text-secondary">
              The API is designed SDK-first: token-prefixed credential families,
              a stable <code>{`{ data, meta.requestId }`}</code> envelope on
              success and <code>{`{ error.code }`}</code> on failure, cursor
              pagination, idempotency keys, and an action catalog that
              self-describes every tool (<code>GET /agent/actions</code> +
              <code>tools/list</code>).
            </p>
            <ul className="oi-text-secondary" style={{ lineHeight: 1.8 }}>
              <li><b>TypeScript/JavaScript</b> — first-class: the envelope, action catalog and webhook envelope map onto typed generics today.</li>
              <li><b>Python</b> — REST + webhook-signature helpers only; no SDK-specific semantics required.</li>
              <li><b>Agent frameworks</b> — LangChain/LlamaIndex/etc. consume the MCP endpoint directly; tool schemas are JSON-Schema.</li>
            </ul>
            <p className="oi-text-secondary">
              Contract guarantees an SDK can rely on: token prefixes never
              change meaning, action names are versioned with the catalog, error
              codes are stable strings, and webhook signing stays HMAC-SHA256
              over <code>timestamp.body</code>.
            </p>
          </section>

        </div>
      </div>
    </div>
  );
}
