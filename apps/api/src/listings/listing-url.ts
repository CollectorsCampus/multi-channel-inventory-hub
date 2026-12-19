import type { ListingUrlResult } from '@hub/connector-sdk';
import { isSkuCode } from '../inventory/sku-code';

/**
 * Drop the seller SKU from a listing lookup when it is a code this hub wrote.
 *
 * The item page shows the seller's own code beside the barcode, as a clue to
 * the manufacturer's item code. Where the hub has stamped the listing, the
 * field holds the hub's code — the very identity the page is already headed
 * with — and repeating it as if it were information from the store would
 * mislead. Done here, with the one parser, rather than re-guessing the shape
 * in the browser.
 */
export function withoutHubCode(result: ListingUrlResult): ListingUrlResult {
  if (result.sku === undefined || !isSkuCode(result.sku)) return result;
  const { sku: _hubCode, ...rest } = result;
  return rest;
}
