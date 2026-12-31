import {
  BadRequestException, Inject, Injectable, NotFoundException, ForbiddenException,
} from '@nestjs/common';
import type { User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AiRetrievalService, type GeoScope } from './retrieval';
import { LLM_PROVIDER, composeExtractive, type LlmProvider, type LlmContext } from './llm.provider';

/**
 * Intel AI assistant (PROMPT 18.B–D).
 *
 * Flow: parse intent → retrieve access-filtered platform data → compose
 * an answer that cites every claim → persist the exchange. The answer
 * contract (C): retrieved data only, Intel refs cited, timestamps shown,
 * verified vs unverified distinguished, uncertainty stated, permissions
 * respected, nothing invented — enforced by construction in the
 * extractive provider and by prompt + post-validation when an external
 * model is configured.
 */

export interface AssistantCitation {
  ref: string;
  title: string | null;
  verificationStatus: string;
  at: Date;
}

export interface AssistantAnswer {
  answer: string;
  citations: AssistantCitation[];
  scope: string;
  window: string;
  retrievedCount: number;
  verifiedCount: number;
  unverifiedCount: number;
  confidence: 'high' | 'medium' | 'low';
  limitations: string[];
  provider: string;
  conversationId?: string;
  intent: Record<string, unknown>;
}

interface ParsedIntent {
  placeTerm?: string;
  categoryKey?: string;
  verification?: string[];
  daysBack: number;
  window: string;
  keywords?: string;
  incidentRef?: string;
  reportRef?: string;
  kind: 'situation' | 'summary' | 'list' | 'incident' | 'status';
}

const DAY = 86400_000;

const TEMPORAL: Array<[RegExp, number, string]> = [
  [/\b(today|tonight|this morning|last 24 ?h(ours?)?)\b/i, 1, 'the last 24 hours'],
  [/\b(yesterday)\b/i, 2, 'the last 48 hours'],
  [/\b(this week|past week|last week|past 7 days|last 7 days)\b/i, 7, 'the last 7 days'],
  [/\b(this month|past month|last 30 days)\b/i, 30, 'the last 30 days'],
  [/\b(latest|recent|now|currently|happening)\b/i, 3, 'the last 72 hours'],
];

const CATEGORY_TERMS: Array<[string, string[]]> = [
  ['elections', ['election', 'vote', 'voting', 'ballot', 'poll', 'campaign', 'inec']],
  ['security', ['security', 'attack', 'kidnap', 'shooting', 'armed', 'robbery', 'terror', 'bandit']],
  ['emergency', ['emergency', 'fire', 'flood', 'flooding', 'collapse', 'rescue', 'accident', 'ambulance']],
  ['weather', ['weather', 'storm', 'rain', 'heatwave', 'drought']],
  ['infrastructure', ['infrastructure', 'power', 'electricity', 'water', 'bridge', 'telecom', 'blackout']],
  ['traffic', ['traffic', 'gridlock', 'road', 'transport', 'transit']],
  ['public_activity', ['protest', 'rally', 'march', 'strike', 'gathering', 'demonstration']],
  ['government', ['government', 'policy', 'ministry', 'decree', 'announcement', 'officials']],
  ['business', ['business', 'market', 'fuel', 'price', 'economy', 'bank']],
  ['environment', ['environment', 'pollution', 'spill', 'wildlife']],
  ['community', ['community', 'aid', 'local news', 'services']],
];

const PLACE_RE = /\b(?:in|around|near|at|for)\s+([A-Za-z][A-Za-z.'’ -]{1,40}?)(?=\s*(?:[?.!,]|$|\b(?:today|yesterday|this|last|past|latest|recent|over|during)\b))/i;
const REF_RE = /\b((?:OI|INC|LV)-\d{4}-\d+)\b/;

@Injectable()
export class AssistantService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly retrieval: AiRetrievalService,
    @Inject(LLM_PROVIDER) private readonly llm: LlmProvider,
  ) {}

  /** NL question → structured intent. Deterministic and explainable —
   *  every derived filter is echoed back in the response for audit. */
  parseIntent(raw: string): ParsedIntent {
    const text = raw.trim();
    const out: ParsedIntent = { daysBack: 3, window: 'the last 72 hours', kind: 'situation' };

    for (const [re, days, label] of TEMPORAL) {
      if (re.test(text)) { out.daysBack = days; out.window = label; break; }
    }

    const ref = REF_RE.exec(text);
    if (ref) {
      out.reportRef = ref[1];
      if (ref[1].startsWith('INC-')) { out.incidentRef = ref[1]; out.kind = 'incident'; }
    }

    if (/disputed|contested|challenged/i.test(text)) {
      out.verification = ['DISPUTED', 'FALSE_OR_RETRACTED'];
      out.kind = 'status';
    } else if (/verified|confirmed|corroborated/i.test(text)) {
      out.verification = ['VERIFIED', 'CORROBORATED'];
      out.kind = 'status';
    }

    if (/\b(summar|overview|brief|roundup|recap|what'?s happening|what is happening|going on)\b/i.test(text)) {
      if (out.kind === 'situation') out.kind = 'summary';
    }
    if (/latest updates?|update(?:s)? (?:on|about)|developments?/i.test(text) && out.incidentRef) {
      out.kind = 'incident';
    } else if (/developments?/i.test(text) && out.kind === 'situation') {
      out.kind = 'list';
    }

    const place = PLACE_RE.exec(text);
    if (place) out.placeTerm = place[1].replace(/[?.!,]+$/, '').trim();

    for (const [key, terms] of CATEGORY_TERMS) {
      if (terms.some((t) => text.toLowerCase().includes(t))) { out.categoryKey = key; break; }
    }

    return out;
  }

  async ask(question: string, user: User | null, conversationId?: string): Promise<AssistantAnswer> {
    if (!question.trim() || question.length > 2000) {
      throw new BadRequestException('question must be 1–2000 characters');
    }
    const intent = this.parseIntent(question);
    const from = new Date(Date.now() - intent.daysBack * DAY);

    // Incident context path — "latest updates on INC-…"
    if (intent.incidentRef) {
      const ctx = await this.retrieval.incidentReports(intent.incidentRef, user);
      if (!ctx) {
        return this.finalize({
          answer: `I couldn't find incident ${intent.incidentRef}, or it is outside your access. Try the incident ref from an incident page.`,
          citations: [], scope: intent.incidentRef, window: 'all time',
          retrievedCount: 0, verifiedCount: 0, unverifiedCount: 0,
          confidence: 'low', limitations: ['Incident not found or not accessible'], provider: 'extractive',
        }, question, user, conversationId, intent);
      }
      const set = ctx.set;
      const context: LlmContext = {
        scope: `incident ${ctx.incident.publicRef} — ${ctx.incident.title} (${[ctx.incident.adminArea?.name, ctx.incident.country.name].filter(Boolean).join(', ')}) [${ctx.incident.status}]`,
        window: 'all linked reports',
        verifiedCount: set.verifiedCount, unverifiedCount: set.unverifiedCount, reports: set.reports,
      };
      const text = await this.synthesize(question, context);
      const limitations = this.limitations(set.restricted, set.total, set.verifiedCount);
      return this.finalize({
        answer: text, citations: this.citations(set.reports), scope: context.scope,
        window: context.window, retrievedCount: set.total,
        verifiedCount: set.verifiedCount, unverifiedCount: set.unverifiedCount,
        confidence: set.total ? 'medium' : 'low', limitations,
        provider: this.providerName,
      }, question, user, conversationId, intent);
    }

    // Geographic retrieval — scope resolution decides the hierarchy level.
    const scope: GeoScope = intent.placeTerm
      ? (await this.retrieval.resolvePlace(intent.placeTerm)) ?? { kind: 'global' }
      : { kind: 'global' };
    const unresolved = !!intent.placeTerm && scope.kind === 'global';

    const set = await this.retrieval.reports(scope, {
      from, categoryKey: intent.categoryKey, verification: intent.verification,
      keywords: intent.reportRef ? undefined : intent.keywords, limit: 10,
    }, user);

    // "Show me OI-…" — a cited deep-dive
    if (intent.reportRef && !intent.incidentRef) {
      const single = await this.retrieval.reports({ kind: 'global' }, { limit: 200 }, user);
      const hit = single.reports.find((r) => r.ref === intent.reportRef);
      if (!hit) {
        return this.finalize({
          answer: `Report ${intent.reportRef} is not available to you — it may not exist, may be deleted, or its geography may be outside your access.`,
          citations: [], scope: intent.reportRef, window: 'n/a',
          retrievedCount: 0, verifiedCount: 0, unverifiedCount: 0,
          confidence: 'low', limitations: ['Report not found or not accessible'], provider: 'extractive',
        }, question, user, conversationId, intent);
      }
      return this.finalize({
        answer: `${hit.ref} — ${hit.title ?? '(untitled)'}\n${hit.summary}\nStatus: ${hit.verificationStatus.toLowerCase()}, reported ${hit.at.toISOString()}${hit.place ? ` in ${hit.place}` : ''}.`,
        citations: [hit], scope: hit.ref, window: 'n/a',
        retrievedCount: 1, verifiedCount: hit.verificationStatus === 'VERIFIED' ? 1 : 0,
        unverifiedCount: hit.verificationStatus === 'UNVERIFIED' ? 1 : 0,
        confidence: 'high', limitations: [], provider: 'extractive',
      }, question, user, conversationId, intent);
    }

    const scopeName = scope.name ?? (scope.kind === 'global' ? 'all accessible areas' : intent.placeTerm!);
    const limitations = this.limitations(set.restricted, set.total, set.verifiedCount);
    if (unresolved) limitations.unshift(`"${intent.placeTerm}" didn't resolve to a known place — showing global results instead`);

    const context: LlmContext = {
      scope: scopeName, window: intent.window,
      verifiedCount: set.verifiedCount, unverifiedCount: set.unverifiedCount,
      reports: set.reports,
      note: intent.verification?.includes('DISPUTED')
        ? 'Disputed items carry active challenges — read the linked report detail before relying on them'
        : undefined,
    };
    const text = await this.synthesize(question, context);

    return this.finalize({
      answer: text,
      citations: this.citations(set.reports),
      scope: scopeName,
      window: intent.window,
      retrievedCount: set.total,
      verifiedCount: set.verifiedCount,
      unverifiedCount: set.unverifiedCount,
      confidence: set.total >= 5 ? 'high' : set.total ? 'medium' : 'low',
      limitations,
      provider: this.providerName,
    }, question, user, conversationId, intent);
  }

  private get providerName() { return this.llm.name; }

  /** LLM with extractive fallback — a provider failure never breaks the
   *  assistant; it degrades to deterministic composition. */
  private async synthesize(question: string, context: LlmContext): Promise<string> {
    if (this.llm.external) {
      try {
        const res = await this.llm.synthesize({ question, context });
        return this.validate(res.text, context) ?? composeExtractive({ question, context });
      } catch {
        return composeExtractive({ question, context });
      }
    }
    const res = await this.llm.synthesize({ question, context });
    return res.text;
  }

  /** Post-validate external output — every OI-/INC- ref it cites must
   *  exist in the retrieved set, else discard and fall back. */
  private validate(text: string, ctx: LlmContext): string | null {
    const cited = new Set(ctx.reports.map((r) => r.ref));
    const mentioned = text.match(/\b(?:OI|INC|LV)-\d{4}-\d+\b/g) ?? [];
    return mentioned.every((m) => cited.has(m)) ? text : null;
  }

  private citations(reports: { ref: string; title: string | null; verificationStatus: string; at: Date }[]) {
    return reports.map((r) => ({ ref: r.ref, title: r.title, verificationStatus: r.verificationStatus, at: r.at }));
  }

  private limitations(restricted: boolean, total: number, verified: number): string[] {
    const out: string[] = [];
    if (restricted) out.push('This location is access-restricted for your account — no reports could be retrieved.');
    if (!total) out.push('No matching published reports — this is an absence of data, not evidence nothing happened.');
    else if (!verified) out.push('Nothing in this set is verified yet — all items are unverified or under review.');
    return out;
  }

  /** Persist the exchange and return the answer. Anonymous callers get a
   *  stateless response (no conversation row). */
  private async finalize(
    answer: Omit<AssistantAnswer, 'conversationId' | 'intent'>,
    question: string,
    user: User | null,
    conversationId: string | undefined,
    intent: ParsedIntent,
  ): Promise<AssistantAnswer> {
    const full = { ...answer, intent: intent as unknown as Record<string, unknown> };
    if (!user) return full;

    let convo = conversationId
      ? await this.prisma.aiConversation.findFirst({ where: { id: conversationId, userId: user.id }, select: { id: true } })
      : null;
    if (conversationId && !convo) throw new ForbiddenException('Conversation not found');
    convo ??= await this.prisma.aiConversation.create({
      data: { userId: user.id, title: question.slice(0, 80) },
      select: { id: true },
    });

    await this.prisma.$transaction([
      this.prisma.aiMessage.create({ data: { conversationId: convo.id, role: 'USER', content: question.slice(0, 2000) } }),
      this.prisma.aiMessage.create({
        data: {
          conversationId: convo.id, role: 'ASSISTANT', content: full.answer,
          citations: full.citations as object[], meta: { scope: full.scope, window: full.window, confidence: full.confidence, provider: full.provider, limitations: full.limitations } as object,
        },
      }),
      this.prisma.aiConversation.update({ where: { id: convo.id }, data: { updatedAt: new Date() } }),
    ]);
    return { ...full, conversationId: convo.id };
  }

  async conversations(user: User) {
    const rows = await this.prisma.aiConversation.findMany({
      where: { userId: user.id }, orderBy: { updatedAt: 'desc' }, take: 20,
      select: { id: true, title: true, updatedAt: true, _count: { select: { messages: true } } },
    });
    return rows.map((r) => ({ id: r.id, title: r.title, updatedAt: r.updatedAt, messageCount: r._count.messages }));
  }

  async conversation(user: User, id: string) {
    const convo = await this.prisma.aiConversation.findFirst({
      where: { id, userId: user.id },
      select: {
        id: true, title: true, createdAt: true,
        messages: {
          orderBy: { createdAt: 'asc' }, take: 100,
          select: { id: true, role: true, content: true, citations: true, meta: true, createdAt: true },
        },
      },
    });
    if (!convo) throw new NotFoundException('Conversation not found');
    return convo;
  }
}
