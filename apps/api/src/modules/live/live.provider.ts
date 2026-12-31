import { createHmac } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * LiveProvider — the seam between Intel Live and managed realtime
 * video infrastructure. Selected provider: LiveKit (see
 * docs/LIVE-PROVIDER-EVALUATION.md) — open SFU, sub-second two-way
 * latency, egress→S3 recording, first-party Flutter SDK, self-host
 * exit path. No custom media transport is built or needed.
 */
export interface LiveProvider {
  readonly name: string;
  /** False when env config is absent — endpoints degrade, never crash. */
  isConfigured(): boolean;
  /** Server-side room creation (idempotent — create before host joins). */
  createRoom(room: string, opts?: { emptyTimeoutSec?: number; maxParticipants?: number }): Promise<void>;
  /** Access grant for one participant — returns the join token + ws url. */
  grantToken(input: {
    room: string;
    identity: string;
    displayName: string;
    role: 'host' | 'viewer' | 'moderator';
    ttlSec?: number;
    metadata?: string;
  }): { token: string; url: string };
  /** Hard-stop a room (end broadcast / emergency termination). */
  endRoom(room: string): Promise<void>;
  /** Remove one participant (moderator intervention). */
  removeParticipant(room: string, identity: string): Promise<void>;
  /** Start/stop MP4 egress → object storage; returns the egress id. */
  startRecording(room: string, outputKey: string): Promise<string | null>;
  stopRecording(egressId: string): Promise<void>;
}

/* ------------------------------------------------------------------ */
/* LiveKit — access tokens are standard HS256 JWTs with a `video` grant */
/* ------------------------------------------------------------------ */

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function signJwt(payload: Record<string, unknown>, secret: string, ttlSec: number): string {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSec }));
  const sig = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

export interface LiveKitConfig {
  url: string;       // wss://host or https://host (REST derived from it)
  apiKey: string;
  apiSecret: string;
  webhookToken: string;
}

@Injectable()
export class LiveKitProvider implements LiveProvider {
  readonly name = 'livekit';
  private readonly log = new Logger(LiveKitProvider.name);
  readonly config: LiveKitConfig;

  constructor(cfg: ConfigService) {
    this.config = {
      url: cfg.get<string>('live.url') ?? '',
      apiKey: cfg.get<string>('live.apiKey') ?? '',
      apiSecret: cfg.get<string>('live.apiSecret') ?? '',
      webhookToken: cfg.get<string>('live.webhookToken') ?? '',
    };
  }

  isConfigured() {
    return Boolean(this.config.url && this.config.apiKey && this.config.apiSecret);
  }

  private get restBase(): string {
    return this.config.url.replace(/^ws/, 'http').replace(/\/$/, '');
  }

  /** Twirp service call with a service-scoped JWT. */
  private async twirp(service: string, method: string, body: Record<string, unknown>) {
    const token = signJwt(
      { iss: this.config.apiKey, sub: '', video: { roomAdmin: true, room: '' } },
      this.config.apiSecret, 600,
    );
    const res = await fetch(`${this.restBase}/twirp/livekit.${service}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`livekit ${service}.${method} ${res.status}: ${text.slice(0, 200)}`);
    }
    return res.json().catch(() => ({}));
  }

  async createRoom(room: string, opts?: { emptyTimeoutSec?: number; maxParticipants?: number }) {
    await this.twirp('RoomService', 'CreateRoom', {
      name: room,
      empty_timeout: opts?.emptyTimeoutSec ?? 300,
      max_participants: opts?.maxParticipants ?? 0,
    });
  }

  grantToken(input: {
    room: string; identity: string; displayName: string;
    role: 'host' | 'viewer' | 'moderator'; ttlSec?: number; metadata?: string;
  }) {
    const publish = input.role !== 'viewer';
    const token = signJwt({
      iss: this.config.apiKey,
      sub: input.identity,
      name: input.displayName,
      metadata: input.metadata ?? '',
      video: {
        roomJoin: true,
        room: input.room,
        canPublish: publish,
        canSubscribe: true,
        canPublishData: true,
        roomAdmin: input.role === 'moderator',
        hidden: false,
      },
    }, this.config.apiSecret, input.ttlSec ?? 3600);
    return { token, url: this.config.url };
  }

  async endRoom(room: string) {
    await this.twirp('RoomService', 'DeleteRoom', { room });
  }

  async removeParticipant(room: string, identity: string) {
    await this.twirp('RoomService', 'RemoveParticipant', { room, identity });
  }

  async startRecording(room: string, outputKey: string): Promise<string | null> {
    const s3 = {
      access_key: process.env.S3_ACCESS_KEY ?? '',
      secret: process.env.S3_SECRET_KEY ?? '',
      endpoint: process.env.S3_ENDPOINT ?? '',
      bucket: process.env.S3_BUCKET ?? 'our-intel-media-dev',
      region: process.env.S3_REGION ?? 'us-east-1',
      force_path_style: true,
    };
    const res = await this.twirp('Egress', 'StartRoomCompositeEgress', {
      room_name: room,
      layout: 'speaker-dark',
      file_outputs: [{ filepath: outputKey, s3 }],
    }) as { egress_id?: string };
    return res?.egress_id ?? null;
  }

  async stopRecording(egressId: string) {
    await this.twirp('Egress', 'StopEgress', { egress_id: egressId });
  }
}
