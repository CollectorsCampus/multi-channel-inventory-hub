/**
 * Read a pickup order from TCGPlayer's order page.
 *
 * Injected into the page only when you click the button, so it must be
 * self-contained: it can use nothing from outside its own body. It reads the
 * order number and the products table and **nothing else** — never the buyer's
 * name or address.
 */
export function readPickupOrder() {
  const orderNumber = location.pathname.match(/^\/orders\/([A-Za-z0-9-]{6,40})\/?$/)?.[1];
  if (!orderNumber) return { error: 'Open a TCGPlayer order first.' };

  const byId = (id) => document.querySelector(`[data-testid="${id}"]`);
  const fulfillment = byId('OrderDetails_OrderStatusBadges_OrderFulfillment')?.innerText ?? '';
  if (!/pickup/i.test(fulfillment)) return { error: 'This is not an in-store pickup order.' };

  // The page holds the table twice, one copy hidden. Read only the visible one.
  const table = [
    ...document.querySelectorAll('[data-testid="OrderDetails_ProductList_Table"]'),
  ].find((t) => t.getClientRects().length > 0);

  const lines = [];
  const links =
    table?.querySelectorAll('[data-testid="OrderDetails_ProductList_ProductLink"]') ?? [];
  for (const link of links) {
    const row = link.closest('tr');
    const headers = [...(row?.closest('table')?.querySelectorAll('thead th') ?? [])].map((th) =>
      th.innerText.trim(),
    );
    // "My Store Price" or "Price" — never the extended "Ext. Price".
    const priceAt = headers.findIndex((h) => /price/i.test(h) && !/ext/i.test(h));
    const quantityAt = headers.indexOf('Quantity');
    const productId = link.getAttribute('href')?.match(/\/(\d+)(?:[/?#]|$)/)?.[1];
    const quantity = Number(row?.cells[quantityAt]?.innerText.trim());
    const unitPrice = row?.cells[priceAt]?.innerText.trim();

    if (!productId || !Number.isInteger(quantity) || quantity < 1 || !unitPrice) {
      return { error: 'A line could not be read. TCGPlayer may have changed this page.' };
    }
    lines.push({ productId, name: link.innerText.trim(), quantity, unitPrice });
  }
  if (lines.length === 0) return { error: 'No products found on this page yet.' };

  // The page's own total guards against a partly drawn or paged table.
  const expected = Number(
    byId('OrderDetails_ProductList_SubtotalQuantity')?.innerText.replace(/[^0-9]/g, ''),
  );
  const read = lines.reduce((sum, line) => sum + line.quantity, 0);
  if (expected && expected !== read) {
    return { error: `Read ${read} items but the page totals ${expected}. Reload and try again.` };
  }

  return { orderNumber, lines };
}
