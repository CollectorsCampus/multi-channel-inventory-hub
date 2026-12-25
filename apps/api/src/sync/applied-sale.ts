/**
 * "Has this sale already been applied to the ledger?"
 *
 * One answer, shared by the inbound worker and pickup orders, because they
 * record the same sale under the same key from two directions.
 *
 * An oversold sale finishes as `conflict` and *was* applied, so it counts; a
 * sale for an unlinked listing is also a `conflict` and was not. The two are told
 * apart by `detail`, which only the unlinked one carries. Matching `ok` alone —
 * as this did before — let a second copy of an oversold sale take stock again.
 */
export function appliedSaleWhere(externalEventId: string) {
  return {
    direction: 'inbound',
    entityType: 'order',
    entityId: externalEventId,
    // `pickup-sale` marks a shop order line a pickup had already recorded.
    operation: { in: ['sale', 'pickup-sale'] },
    OR: [{ outcome: 'ok' }, { outcome: 'conflict', detail: null }],
  };
}
