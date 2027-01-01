'use client';

import { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { api } from '../../../../lib/api';
import { connect, onEvent } from '../../../../lib/realtime';

interface Broadcast {
  id: string; publicRef: string; title: string; description: string | null;
  status: string; precision: string; lat: number | null; lng: number | null;
  access: string; viewerCount: number; peakViewers: number;
  startedAt: string; endedAt: string | null; replayUrl: string | null;
  recordingEnabled: boolean; allowReplay: boolean;
  country: { iso2: string; name: string } | null;
  locality: { name: string } | null;
  category: { key: string; label: string } | null;
  linkedReport: { id: string; publicRef: string; title: string | null } | null;
  host: { id?: string; handle: string } | null;
}

interface ChatMsg {
  id: string; kind: 'CHAT' | 'QUESTION' | 'MODERATION';
  body: string; author?: { handle: string } | { handle: string }[] | null;
  createdAt?: string; at?: string;
}


export default function LiveRoomPage() {
  const { id } = useParams<{ id: string }>();
  const isHost = useSearchParams().get('host') === '1';
  const [b, setB] = useState<Broadcast | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewers, setViewers] = useState(0);
  const [chat, setChat] = useState<ChatMsg[]>([]);
  const [draft, setDraft] = useState('');
  const [asQuestion, setAsQuestion] = useState(false);
  const [videoState, setVideoState] = useState<'idle' | 'connecting' | 'live' | 'replay' | 'unavailable'>('idle');
  const videoRef = useRef<HTMLDivElement>(null);
  const roomRef = useRef<{ disconnect: () => void } | null>(null);

  // Broadcast metadata + chat history
  useEffect(() => {
    void api.get<Broadcast>(`/v1/live/${id}`).then((res) => {
      if (res.ok && res.data) {
        setB(res.data);
        setViewers(res.data.viewerCount);
        if (res.data.status !== 'LIVE') {
          setVideoState(res.data.replayUrl ? 'replay' : 'unavailable');
        }
      } else setError(res.error ?? 'Broadcast not found');
    });
    void api.get<ChatMsg[]>(`/v1/live/${id}/messages?limit=50`).then((res) => {
      if (res.ok && Array.isArray(res.data)) setChat([...res.data].reverse());
    });
  }, [id]);

  // Socket: subscribe to the broadcast room for chat/viewers/end events.
  useEffect(() => {
    const s = connect('live');
    if (!s) return;
    s.emit('subscribe', { broadcastId: id }, () => undefined);
    const offs = [
      onEvent('live', 'broadcast.chat', (e) => {
        const p = e.payload as ChatMsg;
        setChat((c) => [...c.slice(-199), { ...p, kind: 'CHAT' }]);
      }),
      onEvent('live', 'broadcast.question', (e) => {
        const p = e.payload as ChatMsg;
        setChat((c) => [...c.slice(-199), { ...p, kind: 'QUESTION' }]);
      }),
      onEvent('live', 'broadcast.chat.hidden', (e) => {
        const p = e.payload as { id: string };
        setChat((c) => c.filter((m) => m.id !== p.id));
      }),
      onEvent('live', 'broadcast.viewers', (e) => {
        const p = e.payload as { count: number };
        setViewers(p.count);
      }),
      onEvent('live', 'broadcast.ended', () => { setB((x) => x && { ...x, status: 'ENDED' }); }),
      onEvent('live', 'broadcast.terminated', () => { setB((x) => x && { ...x, status: 'TERMINATED' }); }),
    ];
    return () => { s.emit('unsubscribe', { broadcastId: id }); offs.forEach((o) => o()); };
  }, [id]);

  // Media transport — LiveKit room when provider is configured, else replay/idle.
  useEffect(() => {
    if (!b || b.status !== 'LIVE') return;
    let cancelled = false;
    void (async () => {
      type Grant = {
        configured?: boolean; token: string | null; url: string | null;
        status?: string; replayUrl?: string;
      };
      const grant = isHost
        ? await api.get<Grant>(`/v1/live/${id}/host-token`)
        : await api.post<Grant>(`/v1/live/${id}/join`);
      if (cancelled) return;
      if (!grant.ok || !grant.data) { setVideoState('unavailable'); return; }
      if (grant.data.status === 'REPLAY' && grant.data.replayUrl) { setVideoState('replay'); return; }
      if (!grant.data.configured || !grant.data.token) { setVideoState('unavailable'); return; }
      setVideoState('connecting');
      try {
        const { Room, RoomEvent } = await import('livekit-client');
        const room = new Room();
        roomRef.current = room;
        room.on(RoomEvent.TrackSubscribed, (track) => {
          if (track.kind === 'video' || track.kind === 'audio') {
            const el = track.attach();
            if (track.kind === 'video' && videoRef.current) {
              videoRef.current.replaceChildren(el);
            } else if (track.kind === 'audio') {
              document.body.appendChild(el);
            }
          }
        });
        room.on(RoomEvent.TrackUnsubscribed, (track) => track.detach().forEach((el) => el.remove()));
        await room.connect(grant.data.url!, grant.data.token);
        if (isHost) {
          await room.localParticipant.enableCameraAndMicrophone();
          const camPub = room.localParticipant.getTrackPublication('camera' as never)
            ?? [...room.localParticipant.trackPublications.values()].find((t) => t.kind === 'video');
          if (camPub?.track && videoRef.current) {
            videoRef.current.replaceChildren(camPub.track.attach());
          }
        }
        if (!cancelled) setVideoState('live');
      } catch {
        if (!cancelled) setVideoState('unavailable');
      }
    })();
    return () => { cancelled = true; roomRef.current?.disconnect(); };
  }, [b?.status, id, isHost]);

  const sendChat = async () => {
    if (!draft.trim()) return;
    const res = await api.post(`/v1/live/${id}/messages`, {
      body: draft.trim(), kind: asQuestion ? 'QUESTION' : 'CHAT',
    });
    if (res.ok) setDraft('');
  };

  const endBroadcast = async () => {
    if (!window.confirm('End this broadcast?')) return;
    await api.post(`/v1/live/${id}/end`);
  };

  const toggleRecording = async () => {
    await api.patch(`/v1/live/${id}/recording`, { enabled: !b?.recordingEnabled });
    setB((x) => x && { ...x, recordingEnabled: !x.recordingEnabled });
  };

  const reportBroadcast = async () => {
    const choice = window.prompt('Report this broadcast:\n1 = False information\n2 = Harassment\n3 = Violence\n4 = Dangerous content\n5 = Copyright\n6 = Privacy');
    const map: Record<string, string> = {
      '1': 'FALSE_INFORMATION', '2': 'HARASSMENT', '3': 'VIOLENCE',
      '4': 'DANGEROUS_CONTENT', '5': 'COPYRIGHT', '6': 'PRIVACY',
    };
    if (choice && map[choice]) {
      await api.post(`/v1/live/${id}/report`, { reason: map[choice] });
    }
  };

  if (error) return <div className="clips-root"><p className="clip-dim">{error}</p></div>;
  if (!b) return <div className="clips-root"><p className="clip-dim">Loading…</p></div>;

  return (
    <div className="live-room">
      <div className="live-stage">
        <div ref={videoRef} className="live-video" />
        {videoState === 'replay' && b.replayUrl ? (
          <video className="live-video" src={b.replayUrl} controls autoPlay />
        ) : null}
        {videoState === 'connecting' && <p className="live-statemsg">Connecting…</p>}
        {videoState === 'unavailable' && b.status === 'LIVE' && (
          <p className="live-statemsg">Live transport unavailable — chat and status still work below.</p>
        )}
        {b.status !== 'LIVE' && videoState !== 'replay' && (
          <p className="live-statemsg">
            {b.status === 'TERMINATED' ? 'This broadcast was terminated by moderators.' : 'This broadcast has ended.'}
            {!b.replayUrl && b.status === 'ENDED' ? ' No replay available.' : ''}
          </p>
        )}

        <div className="live-room-top">
          {b.status === 'LIVE' ? <span className="live-badge"><span className="live-dot oi-live-ring" aria-hidden="true" /> LIVE</span>
            : <span className="live-badge ended">{b.status}</span>}
          <span className="live-viewers">👁 {viewers}</span>
          {b.recordingEnabled ? <span className="live-rec">● REC</span> : null}
        </div>

        <div className="live-room-meta">
          <h2>{b.title}</h2>
          <p>
            {b.host ? `@${b.host.handle}` : 'Anonymous correspondent'}
            {' · '}{[b.locality?.name, b.country?.name].filter(Boolean).join(', ') || 'Location hidden'}
            {b.category ? ` · ${b.category.label}` : ''}
          </p>
          {b.linkedReport ? (
            <Link className="clip-linked" href={`/intel/${b.linkedReport.publicRef}`}>
              ↳ Linked Intel {b.linkedReport.publicRef}{b.linkedReport.title ? ` — ${b.linkedReport.title}` : ''}
            </Link>
          ) : null}
        </div>

        <div className="live-room-actions">
          {isHost && b.status === 'LIVE' ? (
            <>
              <button onClick={toggleRecording}>{b.recordingEnabled ? '⏹ Stop recording' : '● Record'}</button>
              <button className="danger" onClick={endBroadcast}>End broadcast</button>
            </>
          ) : null}
          <button onClick={reportBroadcast}>⚑ Report</button>
        </div>
      </div>

      <aside className="live-chat">
        <header>Live chat <span className="clip-dim">· {chat.length}</span></header>
        <div className="live-chat-list">
          {chat.map((m, i) => (
            <p key={m.id ?? i} className={m.kind === 'QUESTION' ? 'q' : ''}>
              {m.kind === 'QUESTION' ? '❓ ' : ''}
              <b>@{typeof m.author === 'object' && m.author && 'handle' in m.author
                ? m.author.handle
                : (m as unknown as { author: string }).author ?? 'anon'}</b> {m.body}
            </p>
          ))}
        </div>
        {b.status === 'LIVE' ? (
          <footer>
            <label className="live-check" style={{ fontSize: 12 }}>
              <input type="checkbox" checked={asQuestion} onChange={(e) => setAsQuestion(e.target.checked)} /> Ask a question
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input value={draft} onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && sendChat()}
                placeholder={asQuestion ? 'Ask the broadcaster…' : 'Say something…'} maxLength={1000} />
              <button onClick={sendChat}>Send</button>
            </div>
          </footer>
        ) : null}
      </aside>
    </div>
  );
}
