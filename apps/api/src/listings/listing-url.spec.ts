import { describe, expect, it } from 'vitest';
import { withoutHubCode } from './listing-url';

describe('withoutHubCode', () => {
  it('drops a seller SKU that is a code this hub wrote', () => {
    const result = withoutHubCode({
      url: null,
      barcode: '820650861234',
      sku: 'tcgcsv:704143:SEALED:NORMAL:EN',
    });
    expect(result).toEqual({ url: null, barcode: '820650861234' });
    expect('sku' in result).toBe(false);
  });

  it("keeps a seller's own code, which may be the manufacturer's", () => {
    const input = { url: null, sku: 'JPCBS00101R' };
    expect(withoutHubCode(input)).toEqual(input);
  });

  it('leaves a result with no SKU untouched', () => {
    const input = { url: 'https://shop.example/p', adminUrl: 'https://shop.example/admin' };
    expect(withoutHubCode(input)).toBe(input);
  });
});
