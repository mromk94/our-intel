import { Injectable, Logger } from '@nestjs/common';

export const PUSH_PROVIDER = Symbol('PUSH_PROVIDER');

export interface PushPayload {
  title: string;
  body?: string;
  data?: Record<string, string>;
}

export interface PushResult {
  ok: boolean;
  error?: string;
}

/**
 * Push transport — swap this provider for a real FCM/APNs implementation in
 * production. The dev provider logs the send and records the token so the
 * delivery ledger stays honest (SENT = handed to channel, DELIVERED = ack).
 */
export interface PushProvider {
  send(deviceToken: string, payload: PushPayload): Promise<PushResult>;
}

@Injectable()
export class LogPushProvider implements PushProvider {
  private readonly log = new Logger('PushProvider');

  async send(deviceToken: string, payload: PushPayload): Promise<PushResult> {
    // Dev tokens are opaque strings — real providers validate/refresh them.
    if (!deviceToken || deviceToken.length < 8) {
      return { ok: false, error: 'invalid_device_token' };
    }
    this.log.log(`push → ${deviceToken.slice(0, 12)}… "${payload.title}"`);
    return { ok: true };
  }
}
