import type { Connector, Ctx, OrderReference, SaleEvent } from '@hub/connector-sdk';
import { hasCapability } from '@hub/connector-sdk';
import { completePickup, type PickupDeps } from './pickup-sales';
import { coverSales, draftsOf, PICKUP_ATTRIBUTE, PICKUP_TAG, readLines } from './pickup-lines';

/** Most open drafts asked about in one go. */
const MAX_OPEN = 100;

export interface PickupCoverage {
  orderNumber: string;
  /** Units the pickup records, by sale event id. */
  covered: Map<string, number>;
}

/**
 * Whether a shop order is one of our pickup drafts, checked out — and if so,
 * take the pickup's stock, and say which of the order's lines that accounts for.
 *
 * An order of custom items alone has no sales, so it is recognised by `order`.
 * Three ways, cheapest first: we completed it ourselves; it carries the
 * attribute we put on the draft; or the platform says one of our open drafts,
 * or a copy of one, became it. The last is why a failure here is allowed to
 * throw and retry the job — guessing "not ours" would take the stock twice.
 */
export async function pickupCoverage(
  deps: PickupDeps,
  channelInstanceId: string,
  connector: Connector,
  ctx: Ctx,
  order: OrderReference | null,
  sales: readonly SaleEvent[],
): Promise<PickupCoverage | null> {
  const { prisma } = deps;
  if (!hasCapability(connector.capabilities, 'orders.draft')) return null;

  const orderId = order?.externalOrderId ?? sales[0]?.externalOrderId;
  if (!orderId) return null;

  const shop = { shopChannelInstanceId: channelInstanceId };
  let pickup = await prisma.pickupOrder.findFirst({ where: { ...shop, shopOrderId: orderId } });

  const attribute = (order?.attributes ?? sales[0]?.orderAttributes)?.[PICKUP_ATTRIBUTE];
  if (!pickup && attribute) {
    pickup = await prisma.pickupOrder.findFirst({
      where: {
        ...shop,
        orderNumber: attribute,
        status: { in: ['open', 'completing', 'completed'] },
        // A pickup already tied to another order: this is a second order made
        // from a copy of the draft, and its stock is a new sale.
        shopOrderId: null,
      },
    });
  }

  if (!pickup) {
    const open = await prisma.pickupOrder.findMany({
      where: { ...shop, status: { in: ['open', 'completing'] }, draftOrderId: { not: null } },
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

  await completePickup(deps, pickup.id, orderId);

  return {
    orderNumber: pickup.orderNumber,
    covered: coverSales(sales, readLines(pickup.lines)),
  };
}
