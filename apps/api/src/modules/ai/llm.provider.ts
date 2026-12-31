import { Injectable, Logger } from '@nestjs/common';

/**
 * Model abstraction (PROMPT 18.E) — the assistant and the generative
 * capabilities talk to `LlmProvider`, never to a vendor SDK. Two
 * implementations ship:
 *
 *   ExtractiveLlmProvider — default. Deterministic, runs entirely in
 *   process: answers are assembled from retrieved platform rows, so the
 *   output can only ever contain facts the retrieval layer produced.
 *   Zero external calls, zero privacy surface, always available.
 *
 *   HttpLlmProvider — OpenAI-compatible chat-completions client gated on
 *   AI_EXTERNAL_ENABLED + AI_LLM_BASE_URL/KEY/MODEL. Receives ONLY the
 *   sanitized context (publicRefs, titles, geo names, timestamps,
 *   verification status) — never author identity, contact data or
 *   precise coordinates. Responses are post-validated: cited refs must
 *   come from the retrieved set.
 *
 * Swapping providers = implementing this interface and changing the
 * factory. Application logic is untouched.
 */

export interface CitedReport {
  ref: string;
  title: string | null;
  at: Date;
  verificationStatus: string;
  category: string | null;
  place: string | null;
  summary: string;
}

/** Sanitized retrieval context — the ONLY shape allowed to cross the
 *  provider boundary. Built by the retrieval layer; contains no user
 *  identity, contact data, or coordinates beyond locality name. */
export interface LlmContext {
  scope: string;
  window: string;
  verifiedCount: number;
  unverifiedCount: number;
  reports: CitedReport[];
  note?: string;
}

export interface LlmRequest {
  question: string;
  context: LlmContext;
}

export interface LlmResult {
  text: string;
  /** 'extractive' | 'llm' — surfaced to clients for transparency. */
  provider: string;
}

export interface LlmProvider {
  readonly name: string;
  /** True when calls leave the platform — used for the privacy gate. */
  readonly external: boolean;
  available(): boolean;
  synthesize(req: LlmRequest): Promise<LlmResult>;
  /** Free-form translation — external provider only; the extractive
   *  provider returns null and the service reports unavailability. */
  translate?(text: string, targetLang: string): Promise<string | null>;
}

export const LLM_PROVIDER = Symbol('LLM_PROVIDER');

const STATUS_LABEL: Record<string, string> = {
  VERIFIED: 'verified',
  CORROBORATED: 'corroborated by independent sources',
  UNVERIFIED: 'unverified',
  DISPUTED: 'disputed',
  FALSE_OR_RETRACTED: 'retracted or found false',
};

function ageLabel(at: Date): string {
  const h = Math.max(0, (Date.now() - at.getTime()) / 3600_000);
  if (h < 1) return `${Math.round(h * 60)}m ago`;
  if (h < 24) return `${Math.round(h)}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

/** Compose the deterministic extractive answer — every sentence is
 *  traceable to a retrieved row. Shared by the default provider and
 *  used as the fallback path when an external provider fails. */
export function composeExtractive(req: LlmRequest): string {
  const { context: ctx } = req;
  const lines: string[] = [];

  if (!ctx.reports.length) {
    lines.push(`I found no reports matching your query ${ctx.scope !== 'anywhere' ? `for ${ctx.scope} ` : ''}(${ctx.window}).`);
    lines.push('That may mean nothing was published, or that access-restricted reports exist which you cannot view.');
    return lines.join('\n');
  }

  const verified = ctx.reports.filter((r) => ['VERIFIED', 'CORROBORATED'].includes(r.verificationStatus));
  const unverified = ctx.reports.filter((r) => r.verificationStatus === 'UNVERIFIED');
  const disputed = ctx.reports.filter((r) => ['DISPUTED', 'FALSE_OR_RETRACTED'].includes(r.verificationStatus));

  lines.push(
    `For ${ctx.scope} over ${ctx.window}, ${ctx.reports.length} report${ctx.reports.length === 1 ? '' : 's'} matched — ` +
    `${verified.length} verified/corroborated, ${unverified.length} unverified` +
    (disputed.length ? `, ${disputed.length} disputed or retracted` : '') + '.',
  );

  for (const r of ctx.reports.slice(0, 8)) {
    const status = STATUS_LABEL[r.verificationStatus] ?? r.verificationStatus.toLowerCase();
    lines.push(`• ${r.ref} (${ageLabel(r.at)}${r.place ? `, ${r.place}` : ''}) — ${r.title ?? r.summary.slice(0, 80)} [${status}]`);
  }
  if (ctx.reports.length > 8) lines.push(`…and ${ctx.reports.length - 8} more.`);

  const caveats: string[] = [];
  if (unverified.length) caveats.push(`${unverified.length} of these are unverified community reports — treat as early signals, not confirmed facts`);
  if (disputed.length) caveats.push(`${disputed.length} ${disputed.length === 1 ? 'is' : 'are'} disputed or retracted`);
  if (ctx.note) caveats.push(ctx.note);
  if (caveats.length) lines.push(`Caution: ${caveats.join('; ')}.`);

  return lines.join('\n');
}

@Injectable()
export class ExtractiveLlmProvider implements LlmProvider {
  readonly name = 'extractive';
  readonly external = false;
  available() { return true; }
  async synthesize(req: LlmRequest): Promise<LlmResult> {
    return { text: composeExtractive(req), provider: this.name };
  }
  async translate() { return null; }
}

/**
 * OpenAI-compatible provider. The system prompt is locked to grounded-
 * answer behavior; the context JSON is already sanitized upstream.
 */
@Injectable()
export class HttpLlmProvider implements LlmProvider {
  readonly name = 'llm';
  readonly external = true;
  private readonly log = new Logger(HttpLlmProvider.name);

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly model: string,
    private readonly timeoutMs: number,
  ) {}

  available() {
    return !!(this.baseUrl && this.apiKey && this.model);
  }

  private async chat(system: string, user: string): Promise<string> {
    const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({
        model: this.model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`LLM provider ${res.status}`);
    const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = json.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error('LLM provider returned empty response');
    return text;
  }

  private static readonly ANSWER_SYSTEM = [
    'You are the Our Intel assistant. Answer ONLY from the JSON context provided.',
    'Rules: cite every claim with its Intel ref (e.g. OI-2026-0001). State verification status honestly.',
    'Distinguish verified from unverified. If context is thin, say what is missing.',
    'Never invent reports, places, times or facts. Never speculate. Keep it under 200 words.',
  ].join(' ');

  async synthesize(req: LlmRequest): Promise<LlmResult> {
    const user = `Question: ${req.question}\n\nContext (sanitized):\n${JSON.stringify(req.context)}`;
    const text = await this.chat(HttpLlmProvider.ANSWER_SYSTEM, user);
    return { text, provider: this.name };
  }

  private static readonly TRANSLATE_SYSTEM =
    'You are a translation engine. Output ONLY the translated text, no commentary. Preserve meaning, numbers and names.';

  async translate(text: string, targetLang: string): Promise<string | null> {
    try {
      return await this.chat(HttpLlmProvider.TRANSLATE_SYSTEM, `Translate to ${targetLang}:\n${text}`);
    } catch (e) {
      this.log.warn(`translate failed: ${(e as Error).message}`);
      return null;
    }
  }
}
