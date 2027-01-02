'use client';

import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { EmptyState } from '@our-intel/ui';
import { api } from '../../../../../lib/api';

/* ---- types ---- */

interface AgentIdentity {
  id: string;
  clientId: string;
  name: string;
  description?: string | null;
  provider: string;
  agentType: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
  createdAt: string;
  application?: { id: string; name: string } | null;
  _count?: { connections: number };
}

const STATUS_TONE: Record<string, { label: string; color: string }> = {
  ACTIVE: { label: 'Active', color: 'var(--oi-ok, #3fb27f)' },
  SUSPENDED: { label: 'Suspended', color: 'var(--oi-warn, #d9a441)' },
  REVOKED: { label: 'Revoked', color: 'var(--oi-danger, #e06666)' },
};

const PROVIDER_LABEL: Record<string, string> = {
  chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini',
  'custom-mcp': 'Custom MCP client', 'custom-rest': 'Custom REST agent',
  automation: 'Automation platform', dcr: 'Dynamically registered client',
  custom: 'Custom agent',
};

const fmt = (iso?: string | null) => (iso ? new Date(iso).toLocaleString() : '—');

/** Agent information view — the public identity card behind attribution
 *  chips ("AI-assisted · Personal Assistant"). Shows what the agent IS,
 *  never what it saw or said: no scopes detail per user, no activity,
 *  no conversations. */
export default function AgentIdentityPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const [agent, setAgent] = useState<AgentIdentity | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    api.get<AgentIdentity>(`/v1/connect/agents/${id}/identity`)
      .then((r) => {
        if (!live) return;
        if (r.ok && r.data) setAgent(r.data);
        else setError(r.error ?? 'Request failed');
      })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [id]);

  if (loading) {
    return <main className="oi-page"><p className="oi-caption">Loading agent identity…</p></main>;
  }
  if (error || !agent) {
    return (
      <main className="oi-page">
        <EmptyState
          title="Agent not found"
          body={error ?? 'This agent identity does not exist or is no longer available.'}
          action={{ label: 'Back to Connect', onPress: () => router.push('/connect') }}
        />
      </main>
    );
  }

  const tone = STATUS_TONE[agent.status] ?? STATUS_TONE.ACTIVE;
  const provider = PROVIDER_LABEL[agent.provider] ?? agent.provider;

  return (
    <main className="oi-page" style={{ maxWidth: 640 }}>
      <p className="oi-caption" style={{ marginBottom: 'var(--oi-space-3)' }}>
        <Link href="/connect">Connect</Link> · Agent identity
      </p>

      <div style={{
        display: 'flex', alignItems: 'center', gap: 'var(--oi-space-3)',
        padding: 'var(--oi-space-4)',
        background: 'var(--oi-bg-secondary)', borderRadius: 'var(--oi-radius-md)',
        border: '1px solid var(--oi-border-subtle)',
      }}>
        <span style={{
          width: 44, height: 44, borderRadius: 'var(--oi-radius-md)',
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          background: 'var(--oi-accent-primary)', color: 'var(--oi-text-on-accent)',
          fontWeight: 700, fontSize: 16, flexShrink: 0,
        }}>
          {agent.name.slice(0, 2).toUpperCase()}
        </span>
        <div style={{ minWidth: 0 }}>
          <h1 className="oi-title" style={{ margin: 0, fontSize: 20 }}>{agent.name}</h1>
          <p className="oi-caption" style={{ margin: '2px 0 0' }}>{provider}</p>
        </div>
        <span className="oi-badge" style={{ marginLeft: 'auto', color: tone.color, borderColor: 'currentColor' }}>
          {tone.label}
        </span>
      </div>

      {agent.description && (
        <p className="oi-body" style={{ marginTop: 'var(--oi-space-4)' }}>{agent.description}</p>
      )}

      <dl style={{
        marginTop: 'var(--oi-space-4)', display: 'grid',
        gridTemplateColumns: 'max-content 1fr', gap: '8px 20px',
      }}>
        <dt className="oi-caption">Client ID</dt>
        <dd className="oi-caption" style={{ margin: 0, fontFamily: 'monospace' }}>{agent.clientId}</dd>
        <dt className="oi-caption">Agent type</dt>
        <dd className="oi-caption" style={{ margin: 0 }}>{agent.agentType.toLowerCase()}</dd>
        {agent.application && (
          <>
            <dt className="oi-caption">Application</dt>
            <dd className="oi-caption" style={{ margin: 0 }}>{agent.application.name}</dd>
          </>
        )}
        <dt className="oi-caption">Active connections</dt>
        <dd className="oi-caption" style={{ margin: 0 }}>{agent._count?.connections ?? 0}</dd>
        <dt className="oi-caption">Registered</dt>
        <dd className="oi-caption" style={{ margin: 0 }}>{fmt(agent.createdAt)}</dd>
      </dl>

      <div style={{
        marginTop: 'var(--oi-space-5)', padding: 'var(--oi-space-3)',
        border: '1px solid var(--oi-border-subtle)', borderRadius: 'var(--oi-radius-md)',
      }}>
        <p className="oi-caption" style={{ margin: 0 }}>
          Content stamped with this agent's name was submitted through OUR INTEL CONNECT under
          a user's delegated authorization. The agent's conversations with that user are private
          and are never shown here.{' '}
          <Link href="/connect" style={{ color: 'var(--oi-accent-primary)' }}>
            Manage your own connections →
          </Link>
        </p>
      </div>
    </main>
  );
}
