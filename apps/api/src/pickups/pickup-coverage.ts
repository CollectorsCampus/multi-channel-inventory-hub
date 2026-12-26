import type { Connector, Ctx, SaleEvent } from '@hub/connector-sdk';
import { hasCapability } from '@hub/connector-sdk';
import type { PrismaService } from '../prisma/prisma.service';
import { coverSales, draftsOf, PICKUP_ATTRIBUTE, PICKUP_TAG, readLines } from './pickup-lines';

/** Most open drafts asked about in one go. */
const MAX_OPEN = 100;

export interface PickupCoverage {
  orderNumber: string;
  /** Units already recorded, by sale event id. */
  covered: Map<string, number>;
}

/**
 * Whether a shop order is one of our pickup drafts, completed — and if so, what
 * of it is already in the ledger.
 *
 * A function rather than a provider so the inbound worker needs no new
 * dependency. Three ways to recognise the order, cheapest first: we completed it
 * ourselves; it carries the attribute we put on the draft; or the platform says
 * one of our open drafts, or a copy of one, became it. The last is why a failure here is allowed to
 * throw and retry the job — guessing "not ours" would take the stock twice.
 */
export async function pickupCoverage(
  prisma: PrismaService,
  channelInstanceId: string,
  connector: Connector,
  ctx: Ctx,
  sales: readonly SaleEvent[],
): Promise<PickupCoverage | null> {
  if (!hasCapability(connector.capabilities, 'orders.draft')) return null;

  const orderId = sales[0]?.externalOrderId;
  if (!orderId) return null;

  const shop = { shopChannelInstanceId: channelInstanceId };
  let pickup = await prisma.pickupOrder.findFirst({ where: { ...shop, shopOrderId: orderId } });

  const attribute = sales[0]?.orderAttributes?.[PICKUP_ATTRIBUTE];
  if (!pickup && attribute) {
    pickup = await prisma.pickupOrder.findFirst({
      where: {
        ...shop,
        orderNumber: attribute,
        status: { in: ['open', 'completed'] },
        // A pickup already tied to another order: this is a second order made
        // from a copy of the draft, and its stock is a new sale.
        shopOrderId: null,
      },
    });
  }

  if (!pickup) {
    const open = await prisma.pickupOrder.findMany({
      where: { ...shop, status: 'open', draftOrderId: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: MAX_OPEN,
    });
    if (open.length > 0) {
      const originals = await connector.getDraftOrders!(
        ctx,
        open.map((p) => p.draftOrderId!),
      );
      const tagged = await connector.findDraftOrders!(ctx, { tag: PICKUP_TAG });
      const match = [...originals, ...tagged].find((state) => state.orderId === orderId);
      pickup = (match && open.find((p) => draftsOf(p, [match]).length > 0)) || null;
    }
  }

  if (!pickup) return null;

  if (pickup.shopOrderId !== orderId || pickup.status !== 'completed') {
    await prisma.pickupOrder.update({
      where: { id: pickup.id },
      data: { status: 'completed', shopOrderId: orderId },
    });
  }

  return {
    orderNumber: pickup.orderNumber,
    covered: coverSales(sales, readLines(pickup.lines)),
  };
}
