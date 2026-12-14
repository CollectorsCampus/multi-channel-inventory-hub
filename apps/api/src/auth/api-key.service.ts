import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { isUserRole, roleAtLeast, type UserRole } from '@hub/db';
import { PrismaService } from '../prisma/prisma.service';
import { PasswordService } from './password.service';
import type { AuthenticatedPrincipal } from './auth-provider.interface';

/**
 * API keys for headless automation (TECHNICAL_DESIGN.md §8).
 *
 * Wire format: `hub_<prefix>_<secret>`. The prefix is a non-secret lookup
 * handle stored in the clear (and shown in the UI to identify a key); only the
 * secret half is hashed. That keeps verification to one indexed read plus one
 * argon2 comparison, instead of hashing against every key in the table.
 */

const KEY_NAMESPACE = 'hub';

@Injectable()
export class ApiKeyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
  ) {}

  /**
   * Mint a key. The plaintext is returned exactly once and never stored —
   * callers must surface it to the user immediately.
   */
  async create(params: {
    name: string;
    role: UserRole;
    userId: string;
    ownerRole: UserRole;
    expiresAt?: Date;
  }): Promise<{ id: string; plaintext: string; prefix: string }> {
    if (!roleAtLeast(params.ownerRole, params.role)) {
      throw new Error('An API key cannot be granted a role above its owner.');
    }

    const prefix = randomBytes(6).toString('hex');
    const secret = randomBytes(32).toString('base64url');

    const record = await this.prisma.apiKey.create({
      data: {
        name: params.name,
        prefix,
        keyHash: await this.passwords.hash(secret),
        role: params.role,
        userId: params.userId,
        expiresAt: params.expiresAt ?? null,
      },
    });

    return { id: record.id, prefix, plaintext: `${KEY_NAMESPACE}_${prefix}_${secret}` };
  }

  /** Resolve a presented key to a principal, or null if unusable. */
  async resolve(presented: string): Promise<AuthenticatedPrincipal | null> {
    // Split on the first two underscores only. The secret is base64url, whose
    // alphabet includes `_`, so splitting on every one refused about half of
    // all keys ever minted. The namespace and the hex prefix never contain one.
    const first = presented.indexOf('_');
    const second = first < 0 ? -1 : presented.indexOf('_', first + 1);
    if (second < 0 || presented.slice(0, first) !== KEY_NAMESPACE) return null;

    const prefix = presented.slice(first + 1, second);
    const secret = presented.slice(second + 1);
    if (!prefix || !secret) return null;

    const key = await this.prisma.apiKey.findUnique({
      where: { prefix },
      include: { user: true },
    });

    if (!key || key.revokedAt) return null;
    if (key.expiresAt && key.expiresAt <= new Date()) return null;
    if (!(await this.passwords.verify(key.keyHash, secret))) return null;

    // A key outlives nothing: deactivating the owning user must kill it too.
    if (key.user && !key.user.isActive) return null;

    void this.prisma.apiKey
      .update({ where: { id: key.id }, data: { lastUsedAt: new Date() } })
      .catch(() => undefined);

    const role: UserRole = isUserRole(key.role) ? key.role : 'viewer';

    return {
      userId: key.userId ?? key.id,
      username: key.user?.username ?? `apikey:${key.name}`,
      role,
    };
  }

  /** A user's own keys, newest first. Never the secret — it was never stored. */
  async listFor(userId: string): Promise<
    Array<{
      id: string;
      name: string;
      prefix: string;
      role: string;
      createdAt: Date;
      lastUsedAt: Date | null;
      expiresAt: Date | null;
      revokedAt: Date | null;
    }>
  > {
    return this.prisma.apiKey.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        prefix: true,
        role: true,
        createdAt: true,
        lastUsedAt: true,
        expiresAt: true,
        revokedAt: true,
      },
    });
  }

  /** Revoke one of the user's own keys. False when there is no such key of theirs. */
  async revokeOwn(id: string, userId: string): Promise<boolean> {
    const result = await this.prisma.apiKey.updateMany({
      where: { id, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (result.count > 0) return true;
    // Already revoked counts as done; someone else's key does not.
    return (await this.prisma.apiKey.count({ where: { id, userId } })) > 0;
  }

  async revoke(id: string): Promise<void> {
    await this.prisma.apiKey.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
