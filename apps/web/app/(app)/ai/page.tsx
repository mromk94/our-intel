'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api, getToken } from '../../../lib/api';

interface Citation {
  ref: string;
  title: string | null;
  verificationStatus: string;
  at: string;
}

interface Msg {
  role: 'USER' | 'ASSISTANT';
  content: string;
  citations?: Citation[] | null;
  meta?: { confidence?: string; limitations?: string[]; provider?: string; scope?: string } | null;
  pending?: boolean;
}

interface AskResponse {
  answer: string;
  citations: Citation[];
  scope: string;
  window: string;
  retrievedCount: number;
  verifiedCount: number;
  unverifiedCount: number;
  confidence: string;
  limitations: string[];
  provider: string;
  conversationId?: string;
}

const VERIFY_STYLE: Record<string, string> = {
  VERIFIED: '#34d399', CORROBORATED: '#60a5fa', UNVERIFIED: '#9ca3af',
  DISPUTED: '#fbbf24', FALSE_OR_RETRACTED: '#f87171',
};

const SUGGESTIONS = [
  "What's happening in Lagos?",
  'Summarize today\u2019s reports',
  'Which reports are disputed?',
  'Show me verified flooding reports',
];

export default function AiAssistantPage() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [provider, setProvider] = useState<string>('');
  // Post-mount gate — getToken() during render diverges SSR/client.
  const [authed, setAuthed] = useState(false);
  useEffect(() => setAuthed(!!getToken()), []);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.get<{ provider: string }>('/v1/ai/provider').then((r) => {
      if (r.ok && r.data) setProvider(r.data.provider);
    });
  }, []);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages]);

  async function send(text: string) {
    const q = text.trim();
    if (!q || sending) return;
    setSending(true);
    setInput('');
    setMessages((m) => [...m, { role: 'USER', content: q }, { role: 'ASSISTANT', content: '', pending: true }]);
    const res = await api.post<AskResponse>('/v1/ai/assistant', { question: q, conversationId });
    setSending(false);
    setMessages((m) => {
      const next = [...m];
      const last = next[next.length - 1];
      if (!res.ok || !res.data) {
        next[next.length - 1] = { role: 'ASSISTANT', content: res.error ?? 'The assistant is unavailable right now.' };
        return next;
      }
      setConversationId(res.data.conversationId);
      next[next.length - 1] = {
        role: 'ASSISTANT', content: res.data.answer,
        citations: res.data.citations,
        meta: { confidence: res.data.confidence, limitations: res.data.limitations, provider: res.data.provider, scope: res.data.scope },
      };
      return last ? next : m;
    });
  }

  return (
    <div className="ai-root">
      <header className="ai-head">
        <div>
          <h1>Intel AI</h1>
          <p className="ai-sub">
            Answers cite real Intel reports — verified and unverified are never blurred.
            {provider && <span className="ai-provider">engine: {provider}</span>}
          </p>
        </div>
      </header>

      {!authed && (
        <p className="ai-note">
          <Link href="/login">Sign in</Link> to keep conversation history — answers still respect public access.
        </p>
      )}

      <div className="ai-msgs" ref={listRef}>
        {!messages.length && (
          <div className="ai-empty">
            <p>Ask about community intelligence — places, incidents, verification status.</p>
            <div className="ai-sugg">
              {SUGGESTIONS.map((s) => (
                <button key={s} onClick={() => void send(s)}>{s}</button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`ai-msg ${m.role === 'USER' ? 'user' : 'bot'}`}>
            {m.pending ? (
              <span className="ai-dim">Retrieving reports…</span>
            ) : (
              <>
                <div className="ai-text">{m.content.split('\n').map((l, j) => <p key={j}>{l}</p>)}</div>
                {!!m.citations?.length && (
                  <div className="ai-cites">
                    {m.citations.map((c) => (
                      <Link key={c.ref} href={`/intel/${c.ref}`} className="ai-cite" title={c.title ?? c.ref}>
                        <span className="dot" style={{ background: VERIFY_STYLE[c.verificationStatus] ?? '#9ca3af' }} />
                        {c.ref}
                      </Link>
                    ))}
                  </div>
                )}
                {!!m.meta?.limitations?.length && (
                  <ul className="ai-limits">{m.meta.limitations.map((l, j) => <li key={j}>{l}</li>)}</ul>
                )}
                {m.meta && <span className="ai-conf">confidence: {m.meta.confidence}</span>}
              </>
            )}
          </div>
        ))}
      </div>

      <form
        className="ai-input"
        onSubmit={(e) => { e.preventDefault(); void send(input); }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about reports, places, incidents…"
          maxLength={2000}
        />
        <button type="submit" disabled={sending || !input.trim()}>Ask</button>
      </form>
    </div>
  );
}
