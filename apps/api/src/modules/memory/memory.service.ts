import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PersonalMemoryKind, User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CursorQueryDto, paginateById } from '../../common/pagination/cursor';
import { provenanceStamp, type ActionProvenance } from '../interactions/interactions.service';
import { RoutesService } from '../routes/routes.service';

/* ------------------------------------------------------------------ */
/* CONNECT-17 — Personal Intel Memory.                                 */
/*                                                                     */
/* A user-owned store of authorized personal context that external     */
/* agents read/write under delegated scopes — "Remember that I         */
/* commute between Lekki and VI".                                      */
/*                                                                     */
/* Privacy contract:                                                   */
/* - the user sees and edits EVERYTHING (session read is unfiltered);  */
/* - agent reads are scoped: `precise` entries (any coordinates in     */
/*   `data`) are withheld unless the connection holds memory:precise;  */
/* - kinds are a closed enum — sensitive personal characteristics      */
/*   (health, religion, ethnicity, politics, orientation) cannot be    */
/*   represented, and a guard rejects entries asserting them;          */
/* - every agent access lands in personal_memory_access.               */
/* ------------------------------------------------------------------ */

const KINDS: readonly PersonalMemoryKind[] = [
  'ROUTE', 'LOCATION', 'AREA', 'TOPIC', 'CHANNEL', 'MONITORING', 'NOTE',
];

/** Attribute-assertion guard — these patterns describe the USER having a
 *  sensitive characteristic. Mentions elsewhere are fine; only direct
 *  self-attribute assertions are refused. Kept deliberately narrow. */
const SENSITIVE_ASSERTIONS = [
  /\b(i am|i'm|im)\s+(hiv[- ]?positive|diabetic|pregnant|allergic|disabled|autistic|depressed|bipolar)/i,
  /\b(i am|i'm|im)\s+(muslim|christian|catholic|protestant|jewish|hindu|buddhist|atheist|sunni|shia)/i,
  /\b(i am|i'm|im)\s+(gay|lesbian|bisexual|transgender|queer)\b/i,
  /\b(i am|i'm|im)\s+(a |an )?(supporter|member|voter)\s+of\s+\w+/i,
  /\bmy\s+(hiv|medical|health|diagnosis|religion|ethnicity|political|sexual)\b/i,
];

const hasCoords = (v: unknown, depth = 0): boolean => {
  if (!v || typeof v !== 'object' || depth > 4) return false;
  if (Array.isArray(v)) return v.some((x) => hasCoords(x, depth + 1));
  const o = v as Record<string, unknown>;
  for (const [k, val] of Object.entries(o)) {
    const lk = k.toLowerCase();
    if ((lk === 'lat' || lk === 'latitude' || lk === 'lng' || lk === 'lon' || lk === 'longitude')
      && typeof val === 'number') return true;
    if (hasCoords(val, depth + 1)) return true;
  }
  return false;
};

const AGENT_MINI = {
  select: { id: true, clientId: true, name: true, provider: true, agentType: true },
} as const;

export interface MemoryInput {
  kind: PersonalMemoryKind;
  text: string;
  data?: Record<string, unknown>;
  /** The verbatim instruction — "Remember that I commute between…". */
  sourceInstruction?: string;
}

export interface MemoryAccessContext {
  agentId?: string;
  connectionId?: string;
}

@Injectable()
export class MemoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly routes: RoutesService,
  ) {}

  private assertText(text: string) {
    const t = text?.trim() ?? '';
    if (t.length < 3 || t.length > 500) {
      throw new BadRequestException('Memory text must be 3–500 characters');
    }
    for (const re of SENSITIVE_ASSERTIONS) {
      if (re.test(t)) {
        throw new BadRequestException({
          code: 'SENSITIVE_MEMORY',
          message:
            'This entry asserts a sensitive personal characteristic — memory ' +
            'stores places, routes, topics and preferences only.',
        });
      }
    }
    return t;
  }

  private async logAccess(
    userId: string, access: MemoryAccessContext, action: string,
    memoryId?: string, detail?: Record<string, unknown>,
  ) {
    await this.prisma.personalMemoryAccess.create({
      data: {
        userId, memoryId: memoryId ?? null,
        agentId: access.agentId ?? null,
        connectionId: access.connectionId ?? null,
        action, detail: (detail ?? undefined) as never,
      },
    });
  }

  /* ------------------------------------------------------------- read */

  /** Session read — the owner sees everything, unfiltered. */
  async list(userId: string, kind?: PersonalMemoryKind) {
    const items = await this.prisma.personalMemory.findMany({
      where: { userId, deletedAt: null, ...(kind ? { kind } : {}) },
      orderBy: { updatedAt: 'desc' },
      include: { authorAgent: AGENT_MINI },
    });
    return { items };
  }

  /**
   * Agent read — only what the task needs. `precise` entries (any
   * coordinates in data) are withheld unless `canPrecise` is true —
   * the connection's separately-authorized memory:precise grant.
   * Every call is access-logged.
   */
  async listForAgent(
    userId: string, canPrecise: boolean, access: MemoryAccessContext,
    kind?: PersonalMemoryKind,
  ) {
    const items = await this.prisma.personalMemory.findMany({
      where: {
        userId, deletedAt: null,
        ...(kind ? { kind } : {}),
        ...(canPrecise ? {} : { precise: false }),
      },
      orderBy: { updatedAt: 'desc' },
      include: { authorAgent: AGENT_MINI },
    });
    await this.logAccess(userId, access, 'READ', undefined, {
      count: items.length, kind: kind ?? null, precise: canPrecise,
    });
    return { items };
  }

  /** The user's own access log — who read or changed what, when. */
  async accessLog(userId: string, q: CursorQueryDto) {
    const page = await paginateById(this.prisma.personalMemoryAccess, q, {
      where: { userId },
      include: {
        agent: AGENT_MINI,
        memory: { select: { id: true, kind: true, text: true } },
      },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  /* ------------------------------------------------------------ write */

  async remember(
    userId: string, dto: MemoryInput,
    provenance?: ActionProvenance,
    access?: MemoryAccessContext,
  ) {
    if (!KINDS.includes(dto.kind)) {
      throw new BadRequestException(`Memory kind must be one of: ${KINDS.join(', ')}`);
    }
    const text = this.assertText(dto.text);
    const data = dto.data ?? {};
    const precise = hasCoords(data);

    // Route bridge — "authorized preferred route" materializes a real
    // SavedRoute so route intelligence (analyze/monitor) can use it.
    let refType: string | null = null;
    let refId: string | null = null;
    if (dto.kind === 'ROUTE' && precise) {
      const o = data.origin as { lat?: number; lng?: number; label?: string } | undefined;
      const d = data.destination as { lat?: number; lng?: number; label?: string } | undefined;
      if (o?.lat != null && o?.lng != null && d?.lat != null && d?.lng != null) {
        const route = await this.routes.save(userId, {
          name: text.length > 120 ? text.slice(0, 117) + '…' : text,
          originLabel: o.label, destLabel: d.label,
          originLat: o.lat, originLng: o.lng, destLat: d.lat, destLng: d.lng,
        });
        refType = 'saved_route';
        refId = route.id;
      }
    }

    // Same kind + same statement → update rather than duplicate.
    const existing = await this.prisma.personalMemory.findFirst({
      where: { userId, kind: dto.kind, deletedAt: null, text: { equals: text, mode: 'insensitive' } },
    });

    const stamp = provenanceStamp(provenance);
    let row;
    if (existing) {
      row = await this.prisma.personalMemory.update({
        where: { id: existing.id },
        data: {
          data: data as never, precise,
          refType: refType ?? existing.refType,
          refId: refId ?? existing.refId,
          authoredVia: stamp.authoredVia, authorAgentId: stamp.authorAgentId,
          sourceInstruction: dto.sourceInstruction ?? existing.sourceInstruction,
        },
        include: { authorAgent: AGENT_MINI },
      });
      if (access) {
        await this.logAccess(userId, access, 'UPDATE', row.id, { refreshed: true });
      }
      return { ...row, updated: true };
    }

    row = await this.prisma.personalMemory.create({
      data: {
        userId, kind: dto.kind, text,
        data: data as never, precise, refType, refId,
        authoredVia: stamp.authoredVia, authorAgentId: stamp.authorAgentId,
        sourceInstruction: dto.sourceInstruction ?? null,
      },
      include: { authorAgent: AGENT_MINI },
    });
    if (access) await this.logAccess(userId, access, 'WRITE', row.id);
    return { ...row, updated: false };
  }

  async update(
    userId: string, id: string,
    dto: { text?: string; data?: Record<string, unknown>; kind?: PersonalMemoryKind },
    provenance?: ActionProvenance,
    access?: MemoryAccessContext,
  ) {
    const row = await this.prisma.personalMemory.findFirst({
      where: { id, userId, deletedAt: null },
    });
    if (!row) throw new NotFoundException('Memory not found');
    if (dto.kind && !KINDS.includes(dto.kind)) {
      throw new BadRequestException(`Memory kind must be one of: ${KINDS.join(', ')}`);
    }
    const text = dto.text !== undefined ? this.assertText(dto.text) : row.text;
    const data = dto.data ?? (row.data as Record<string, unknown>);
    const stamp = provenanceStamp(provenance);
    const updated = await this.prisma.personalMemory.update({
      where: { id: row.id },
      data: {
        text, kind: dto.kind ?? row.kind,
        data: data as never, precise: hasCoords(data),
        ...(provenance ? {
          authoredVia: stamp.authoredVia, authorAgentId: stamp.authorAgentId,
        } : {}),
      },
      include: { authorAgent: AGENT_MINI },
    });
    if (access) {
      await this.logAccess(userId, access, 'UPDATE', row.id, {
        fields: Object.keys(dto),
      });
    }
    return updated;
  }

  async remove(
    userId: string, id: string,
    provenance?: ActionProvenance,
    access?: MemoryAccessContext,
  ) {
    const row = await this.prisma.personalMemory.findFirst({
      where: { id, userId, deletedAt: null },
    });
    if (!row) throw new NotFoundException('Memory not found');
    await this.prisma.personalMemory.update({
      where: { id: row.id }, data: { deletedAt: new Date() },
    });
    if (access) await this.logAccess(userId, access, 'DELETE', row.id);
    return { removed: true };
  }

  /* -------------------------------------------------- agent-side gate */

  /**
   * Whether a write/update payload carries precise coordinates — the
   * caller checks the connection's memory:precise grant before calling
   * remember/update with it.
   */
  payloadIsPrecise(data: unknown): boolean {
    return hasCoords(data);
  }

  forbiddenPrecise(): never {
    throw new ForbiddenException({
      code: 'SCOPE_DENIED',
      message:
        'This memory carries precise location data — it requires the ' +
        'separately-authorized memory:precise scope.',
      requiredScope: 'memory:precise',
    });
  }
}
