import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@hub/db';
import { SalesSummaryService, SUMMARY_LAST_SENT_KEY } from './sales-summary.service';
import type { EmailService, EmailSettings } from './email.service';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * What the daily summary counts. The properties that matter: an oversold sale
 * and a sale for an unlinked listing are both counted (stock movements would
 * miss them), a redelivered sale is counted once, and a day is sent once.
 */

const url = process.env.TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

let prisma: PrismaClient;
let sent: Array<{ subject: string; text: string }>;
let settings: EmailSettings;
let summary: SalesSummaryService;
let channelId: string;
let itemId: string;

// Sun 13 Dec 2026 in Chicago is 06:00Z on the 13th to 06:00Z on the 14th.
const WINDOW = {
  day: '2026-12-13',
  from: new Date('2026-12-13T06:00:00Z'),
  to: new Date('2026-12-14T06:00:00Z'),
};
const INSIDE = new Date('2026-12-13T20:00:00Z');

function sale(listing: string, quantity: number, ref = 'o') {
  return {
    type: 'sale',
    externalListingId: listing,
    quantity,
    orderReference: ref,
    externalEventId: ref,
  };
}

async function log(
  outcome: string,
  payload: unknown,
  entityId: string,
  ts: Date = INSIDE,
): Promise<void> {
  await prisma.syncEvent.create({
    data: {
      direction: 'inbound',
      channelInstanceId: channelId,
      entityType: 'order',
      entityId,
      operation: 'sale',
      outcome,
      payload: payload === null ? null : JSON.stringify(payload),
      ts,
    },
  });
}

describeDb('SalesSummaryService', () => {
  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  beforeEach(async () => {
    await prisma.syncEvent.deleteMany();
    await prisma.setting.deleteMany();
    await prisma.stockMovement.deleteMany();
    await prisma.channelAllocation.deleteMany();
    await prisma.inventoryItem.deleteMany();
    await prisma.sku.deleteMany();
    await prisma.catalogItem.deleteMany();
    await prisma.channelInstance.deleteMany();

    const channel = await prisma.channelInstance.create({
      data: { connectorKey: 'shopify', displayName: 'Store', config: '{}' },
    });
    channelId = channel.id;
    const catalog = await prisma.catalogItem.create({
      data: {
        name: 'Booster Pack',
        searchName: 'booster pack',
        skus: { create: [{ condition: 'SEALED', printing: 'NORMAL', language: 'EN' }] },
      },
      include: { skus: true },
    });
    const item = await prisma.inventoryItem.create({
      data: { skuId: catalog.skus[0]!.id, quantityOnHand: 4 },
    });
    itemId = item.id;
    await prisma.channelAllocation.create({
      data: {
        inventoryItemId: itemId,
        channelInstanceId: channelId,
        mode: 'pooled',
        externalListingId: 'gid-linked',
      },
    });

    sent = [];
    settings = {
      enabled: true,
      host: 'smtp',
      port: 587,
      secure: false,
      username: '',
      from: 'hub@example.com',
      to: 'owner@example.com',
      threshold: 'warning',
      oversellSeverity: 'warning',
      summaryEnabled: true,
      summaryHour: 7,
      timeZone: 'America/Chicago',
    };
    const email = {
      current: async () => settings,
      sendMessage: async (subject: string, text: string) => {
        sent.push({ subject, text });
      },
    } as unknown as EmailService;
    summary = new SalesSummaryService(prisma as unknown as PrismaService, email);
  });

  it('counts linked, oversold and unlinked sales once each, and nothing outside the day', async () => {
    await log('ok', { sale: sale('gid-linked', 2, 'a'), conflicts: [] }, 'a');
    await log(
      'conflict',
      { sale: sale('gid-linked', 3, 'b'), conflicts: [{ code: 'oversell_pooled', shortfall: 1 }] },
      'b',
    );
    // Redelivered: logged twice, sold once.
    await log('conflict', sale('gid-unlinked', 1, 'c'), 'c');
    await log('conflict', sale('gid-unlinked', 1, 'c'), 'c');
    // Logged before the sale was kept in the payload.
    await log('ok', { quantityOnHand: 1, conflicts: [] }, 'd');
    // Failed attempts and other days are not sales.
    await log('error', { sale: sale('gid-linked', 9, 'e') }, 'e');
    await log('ok', { sale: sale('gid-linked', 9, 'f') }, 'f', new Date('2026-12-13T05:59:59Z'));

    const { lines, unknown } = await summary.linesFor(WINDOW);

    expect(unknown).toBe(1);
    expect(lines).toEqual([
      {
        channel: 'Store (shopify)',
        label: 'Booster Pack',
        quantity: 2,
        oversoldBy: 0,
        unlinked: false,
        onHand: 4,
      },
      {
        channel: 'Store (shopify)',
        label: 'Booster Pack',
        quantity: 3,
        oversoldBy: 1,
        unlinked: false,
        onHand: 4,
      },
      {
        channel: 'Store (shopify)',
        label: 'listing gid-unlinked',
        quantity: 1,
        oversoldBy: 0,
        unlinked: true,
      },
    ]);
  });

  it('sends yesterday once, at or after the hour, in the operator’s zone', async () => {
    await log('ok', { sale: sale('gid-linked', 2, 'a'), conflicts: [] }, 'a');

    // 06:00 in Chicago on the 14th: before the hour.
    expect(await summary.tick(new Date('2026-12-14T12:00:00Z'))).toBe('not-yet');
    // 08:00 in Chicago.
    expect(await summary.tick(new Date('2026-12-14T14:00:00Z'))).toBe('sent');
    expect(await summary.tick(new Date('2026-12-14T15:00:00Z'))).toBe('already-sent');

    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe(
      '[Inventory Hub] Sales on Sun, Dec 13, 2026: 2 units of 1 product',
    );
    expect(
      (await prisma.setting.findUnique({ where: { key: SUMMARY_LAST_SENT_KEY } }))?.value,
    ).toBe('2026-12-13');
  });

  it('sends nothing while the summary or email is off', async () => {
    settings.summaryEnabled = false;
    expect(await summary.tick(new Date('2026-12-14T14:00:00Z'))).toBe('disabled');
    expect(sent).toHaveLength(0);
  });
});
