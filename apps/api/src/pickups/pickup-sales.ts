import { createHash } from 'node:crypto';
import type { SaleEvent } from '@hub/connector-sdk';
import { saleKey } from '@hub/connector-tcgplayer';
import type { PrismaService } from '../prisma/prisma.service';
import type { InventoryService } from '../inventory/inventory.service';
import type { AlertsService } from '../sync/alerts.service';
import type { SyncEventService } from '../sync/sync-event.service';
import { appliedSaleWhere } from '../sync/applied-sale';
import { ITEM_LABEL_SELECT, labelFromRow } from '../sync/item-label';
import { readLines, type PickupLine } from './pickup-lines';

/** A claim older than this belongs to a process that died part way. */
const STALE_MS = 2 * 60_000;

export interface PickupDeps {
  prisma: PrismaService;
  inventory: InventoryService;
  syncEvents: SyncEventService;
  alerts: AlertsService;
}

/**
 * The shop order has been checked out, so take the pickup's stock off the
 * ledger.
 *
 * The order webhook and someone opening the pickup list can both notice at
 * once, so the pickup is claimed first and only the winner records. Returns
 * what the winner could not take in full; the loser gets nothing to say.
 */
export async function completePickup(
  deps: PickupDeps,
  pickupId: string,
  shopOrderId?: string,
): Promise<string[]> {
  const order = shopOrderId ? { shopOrderId } : {};
  const claimed = await deps.prisma.pickupOrder.updateMany({
    where: {
      id: pickupId,
      OR: [
        { status: 'open' },
        { status: 'completing', updatedAt: { lt: new Date(Date.now() - STALE_MS) } },
      ],
    },
    data: { status: 'completing', ...order },
  });
  if (claimed.count === 0) return [];

  const pickup = await deps.prisma.pickupOrder.findUniqueOrThrow({ where: { id: pickupId } });
  const lines = readLines(pickup.lines);

  // One sale per item: the same single at two prices is two lines but one key.
  const waiting = new Map<string, PickupLine[]>();
  for (const line of lines) {
    if (!line.inventoryItemId || line.recorded) continue;
    waiting.set(line.inventoryItemId, [...(waiting.get(line.inventoryItemId) ?? []), line]);
  }

  const warnings: string[] = [];
  for (const [inventoryItemId, group] of waiting) {
    const name = group[0]!.name;
    const quantity = group.reduce((total, line) => total + line.quantity, 0);
    try {
      const sale = await recordSale(deps, pickup.sourceChannelInstanceId, pickup.orderNumber, {
        ...group[0]!,
        inventoryItemId,
        quantity,
      });
      for (const line of group) {
        line.recorded = true;
        line.saleKey = sale.key;
      }
      if (sale.short > 0) {
        warnings.push(`${name}: the hub showed ${quantity - sale.short} on hand. Check the count.`);
        await alert(deps, pickup, inventoryItemId, 'oversell', (label) => ({
          title: `Oversold by ${sale.short}: ${label}`,
          detail:
            `TCGPlayer pickup ${pickup.orderNumber} was checked out for ${quantity}, ` +
            `but the hub held ${quantity - sale.short}.`,
        }));
      }
    } catch (error) {
      const reason = (error as Error).message;
      warnings.push(`${name}: stock was not adjusted (${reason}). Adjust it by hand.`);
      await alert(deps, pickup, inventoryItemId, 'sync_failure', (label) => ({
        title: `Stock not taken for a pickup: ${label}`,
        detail:
          `TCGPlayer pickup ${pickup.orderNumber} was checked out, but ${quantity} could not ` +
          `be taken off (${reason}). Adjust it by hand.`,
      }));
    }
  }

  await deps.prisma.pickupOrder.update({
    where: { id: pickupId },
    data: { status: 'completed', lines: JSON.stringify(lines), ...order },
  });
  return warnings;
}

async function alert(
  deps: PickupDeps,
  pickup: { sourceChannelInstanceId: string },
  inventoryItemId: string,
  kind: 'oversell' | 'sync_failure',
  text: (label: string) => { title: string; detail: string },
): Promise<void> {
  const item = await deps.prisma.inventoryItem.findUnique({
    where: { id: inventoryItemId },
    select: ITEM_LABEL_SELECT,
  });
  await deps.alerts.raise({
    kind,
    severity: 'warning',
    channelInstanceId: pickup.sourceChannelInstanceId,
    ...(item ? { inventoryItemId } : {}),
    ...text(item ? labelFromRow(item) : 'an item'),
  });
}

async function recordSale(
  { prisma, inventory, syncEvents }: PickupDeps,
  sourceId: string,
  orderNumber: string,
  line: PickupLine & { inventoryItemId: string },
): Promise<{ key: string; short: number }> {
  const source = await prisma.channelAllocation.findFirst({
    where: { inventoryItemId: line.inventoryItemId, channelInstanceId: sourceId },
    select: { id: true, externalListingId: true },
  });

  // The pull sheet's own key when the item is linked on TCGPlayer, so one that
  // already recorded this sale is noticed.
  const key = source?.externalListingId
    ? saleKey(orderNumber, source.externalListingId)
    : createHash('sha256')
        .update(`pickup:${orderNumber}:${line.inventoryItemId}`)
        .digest('hex')
        .slice(0, 40);

  const already = await prisma.syncEvent.findFirst({
    where: appliedSaleWhere(key),
    select: { id: true },
  });
  if (already) return { key, short: 0 };

  const sale: SaleEvent = {
    type: 'sale',
    externalListingId: source?.externalListingId ?? `tcgplayer-product:${line.productId}`,
    quantity: line.quantity,
    orderReference: orderNumber,
    externalEventId: key,
  };
  const syncEventId = await syncEvents.begin({
    direction: 'inbound',
    channelInstanceId: sourceId,
    entityType: 'order',
    entityId: key,
    operation: 'sale',
    payload: sale,
  });

  try {
    const outcome = await inventory.applySaleFromChannel(
      line.inventoryItemId,
      source?.id ?? null,
      line.quantity,
      { orderReference: orderNumber },
    );
    const short = outcome.conflicts.find((c) => c.code === 'oversell_on_hand')?.shortfall ?? 0;
    await syncEvents.finish(syncEventId, outcome.conflicts.length ? 'conflict' : 'ok', {
      payload: {
        sale,
        pickup: orderNumber,
        inventoryItemId: line.inventoryItemId,
        taken: line.quantity - short,
        quantityOnHand: outcome.ledger.quantityOnHand,
        conflicts: outcome.conflicts,
      },
    });
    return { key, short };
  } catch (error) {
    await syncEvents.finish(syncEventId, 'error', { detail: (error as Error).message });
    throw error;
  }
}
