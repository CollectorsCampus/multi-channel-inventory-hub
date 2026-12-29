import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@hub/db';
import { ApiKeyService } from './api-key.service';
import { PasswordService } from './password.service';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * A user's own keys — what the browser extension authenticates with. The
 * properties that matter: a key works until it is revoked, only its owner can
 * revoke it, and nobody else's key can be revoked by guessing an id.
 */

const url = process.env.TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

let prisma: PrismaClient;
let keys: ApiKeyService;

async function user(username: string) {
  return prisma.user.create({
    data: { username, role: 'editor', provider: 'local', passwordHash: 'x' },
  });
}

describeDb('ApiKeyService', () => {
  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  beforeEach(async () => {
    await prisma.apiKey.deleteMany();
    await prisma.session.deleteMany();
    await prisma.user.deleteMany();
    keys = new ApiKeyService(prisma as unknown as PrismaService, new PasswordService());
  });

  it('lists a user’s keys without their secrets, and a key works until revoked', async () => {
    const owner = await user('owner');
    const created = await keys.create({
      name: 'TCGPlayer extension',
      role: 'editor',
      userId: owner.id,
      ownerRole: 'editor',
    });

    const listed = await keys.listFor(owner.id);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ name: 'TCGPlayer extension', prefix: created.prefix });
    // Everything after the prefix, not `split('_')[2]`: the secret may hold `_`,
    // and one that starts with it would leave nothing to look for.
    const secret = created.plaintext.slice(`hub_${created.prefix}_`.length);
    expect(secret.length).toBeGreaterThan(40);
    expect(JSON.stringify(listed)).not.toContain(secret);

    expect(await keys.resolve(created.plaintext)).toMatchObject({ role: 'editor' });
    expect(await keys.revokeOwn(created.id, owner.id)).toBe(true);
    expect(await keys.resolve(created.plaintext)).toBeNull();
    // Revoking twice is still done, not an error.
    expect(await keys.revokeOwn(created.id, owner.id)).toBe(true);
  });

  /**
   * The secret is base64url, which includes `_`. Splitting the whole key on
   * underscores refused every key whose secret happened to contain one — about
   * half of them. Minting many proves none is refused.
   */
  it('accepts every key it mints, whatever its secret contains', async () => {
    const owner = await user('owner');
    // Mint until one's secret contains an underscore — about every other key.
    let withUnderscore: { plaintext: string; prefix: string } | undefined;
    for (let i = 0; i < 64 && !withUnderscore; i++) {
      const k = await keys.create({
        name: `k${i}`,
        role: 'viewer',
        userId: owner.id,
        ownerRole: 'editor',
      });
      expect(await keys.resolve(k.plaintext)).not.toBeNull();
      if (k.plaintext.split('_').length > 3) withUnderscore = k;
    }
    const minted = [withUnderscore!];
    expect(withUnderscore).toBeDefined();
    expect(await keys.resolve(`hub_${minted[0]!.prefix}_wrong`)).toBeNull();
  });

  it('refuses to revoke someone else’s key', async () => {
    const owner = await user('owner');
    const other = await user('other');
    const created = await keys.create({
      name: 'mine',
      role: 'editor',
      userId: owner.id,
      ownerRole: 'editor',
    });

    expect(await keys.revokeOwn(created.id, other.id)).toBe(false);
    expect(await keys.resolve(created.plaintext)).not.toBeNull();
  });
});
