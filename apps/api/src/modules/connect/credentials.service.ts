import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type {
  ConnectAgent,
  ConnectConnection,
  ConnectCredential,
  ConnectPermission,
  User,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  ACCESS_TOKEN_PREFIX,
  ACCESS_TOKEN_TTL_MS,
  REFRESH_TOKEN_PREFIX,
  REFRESH_TOKEN_TTL_MS,
} from './scope-registry';

export interface AgentContext {
  credential: ConnectCredential;
  connection: ConnectConnection & { permissions: ConnectPermission[] };
  agent: ConnectAgent & { application: { rateLimitPerMin: number | null } | null };
  user: User;
}

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Delegated credentials — the agent's bearer plane.
 *
 * Same doctrine as user_sessions + OrgApiKey: plaintext tokens are
 * minted in memory, returned to the caller exactly once, and only
 * sha256 hashes persist. Resolution walks the full authority chain —
 * credential → connection → agent → user — and every link must be
 * live, or the token is dead.
 */
@Injectable()
export class CredentialsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Mint an access+refresh pair for a live connection. Plaintext returned once. */
  async issuePair(connectionId: string) {
    const accessToken = ACCESS_TOKEN_PREFIX + randomBytes(32).toString('hex');
    const refreshToken = REFRESH_TOKEN_PREFIX + randomBytes(32).toString('hex');
    const accessExpiresAt = new Date(Date.now() + ACCESS_TOKEN_TTL_MS);
    const refreshExpiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);
    await this.prisma.connectCredential.createMany({
      data: [
        {
          connectionId,
          credentialType: 'ACCESS_TOKEN',
          credentialHash: hash(accessToken),
          expiresAt: accessExpiresAt,
        },
        {
          connectionId,
          credentialType: 'REFRESH_TOKEN',
          credentialHash: hash(refreshToken),
          expiresAt: refreshExpiresAt,
        },
      ],
    });
    return { accessToken, refreshToken, accessExpiresAt, refreshExpiresAt };
  }

  /**
   * Resolve an access token to its full authority context.
   * Returns null on any failed link — callers treat null as 401.
   * Touches last-used bookkeeping best-effort.
   */
  async resolve(token: string): Promise<AgentContext | null> {
    const credential = await this.prisma.connectCredential.findUnique({
      where: { credentialHash: hash(token) },
      include: { connection: { include: {
        agent: { include: { application: { select: { rateLimitPerMin: true } } } },
        user: true, permissions: true,
      } } },
    });
    if (!credential || credential.credentialType !== 'ACCESS_TOKEN') return null;
    const now = new Date();
    const ctx = this.validateChain(credential, now);
    if (!ctx) return null;

    const { connection } = credential;
    void this.prisma.connectCredential
      .update({ where: { id: credential.id }, data: { lastUsedAt: now } })
      .catch(() => undefined);
    void this.prisma.connectConnection
      .update({ where: { id: connection.id }, data: { lastActivityAt: now } })
      .catch(() => undefined);
    return { credential, connection, agent: connection.agent, user: connection.user };
  }

  /**
   * Every link in the chain must be live. Expired-but-still-ACTIVE
   * connections are flipped to EXPIRED here (lazy sweep) and their
   * credentials die with them.
   */
  private validateChain(credential: ConnectCredential & {
    connection: ConnectConnection & { agent: ConnectAgent; user: User; permissions: ConnectPermission[] };
  }, now: Date): boolean {
    if (credential.revokedAt || credential.expiresAt <= now) return false;
    const { connection } = credential;
    if (connection.status === 'ACTIVE' && connection.expiresAt && connection.expiresAt <= now) {
      void this.expireConnection(connection.id).catch(() => undefined);
      return false;
    }
    if (connection.status !== 'ACTIVE' || connection.revokedAt) return false;
    if (connection.agent.status !== 'ACTIVE') return false;
    if (connection.user.status !== 'ACTIVE' || connection.user.deletedAt) return false;
    return true;
  }

  /** Lazy expiry — flip the grant and kill its credential family. */
  async expireConnection(connectionId: string) {
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.connectConnection.update({
        where: { id: connectionId },
        data: { status: 'EXPIRED', revokedAt: now },
      }),
      this.prisma.connectCredential.updateMany({
        where: { connectionId, revokedAt: null },
        data: { revokedAt: now },
      }),
    ]);
  }

  /**
   * Refresh rotation — mirrors the session doctrine. The presented
   * refresh credential is consumed (revoked + replacedBy link); a
   * rotated-or-dead refresh presented again revokes the entire
   * credential family for the connection.
   */
  async rotate(refreshToken: string) {
    const cred = await this.prisma.connectCredential.findUnique({
      where: { credentialHash: hash(refreshToken) },
      include: { connection: { include: { agent: true, user: true } } },
    });
    if (!cred || cred.credentialType !== 'REFRESH_TOKEN' || !cred.connection) {
      throw new UnauthorizedException('Invalid refresh token');
    }
    const now = new Date();

    // Reuse of a rotated refresh token = the old token leaked — kill
    // the whole family (same rule as user_sessions).
    if (cred.revokedAt) {
      await this.revokeFamily(cred.connectionId);
      throw new UnauthorizedException('Refresh token reuse detected — connection credentials revoked');
    }
    const usable =
      cred.expiresAt > now &&
      cred.connection.status === 'ACTIVE' &&
      !cred.connection.revokedAt &&
      cred.connection.agent.status === 'ACTIVE' &&
      cred.connection.user.status === 'ACTIVE' &&
      !cred.connection.user.deletedAt;
    if (!usable) {
      throw new UnauthorizedException('Refresh token expired or grant not active');
    }

    const pair = await this.issuePair(cred.connectionId);
    await this.prisma.connectCredential.update({
      where: { id: cred.id },
      data: { revokedAt: now },
    });
    // Record the rotation link — the new pair's access row is found by
    // hash since createMany doesn't return ids.
    const fresh = await this.prisma.connectCredential.findUnique({
      where: { credentialHash: hash(pair.accessToken) },
      select: { id: true },
    });
    if (fresh) {
      await this.prisma.connectCredential.update({
        where: { id: cred.id },
        data: { replacedById: fresh.id },
      });
    }
    return pair;
  }

  /** Revoke every credential on a connection (rotation leak, revoke, suspend). */
  async revokeFamily(connectionId: string) {
    await this.prisma.connectCredential.updateMany({
      where: { connectionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
