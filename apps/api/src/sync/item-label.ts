/**
 * How an inventory item is named to a person reading an alert or an email:
 * `Name — Set · condition`, omitting what is unknown or says nothing.
 *
 * `SEALED` and `NA` are left off: "Booster Box · SEALED" tells the reader
 * nothing the name did not. Printing and language appear only when they are
 * not the default, for the same reason.
 */
export interface LabelledItem {
  name: string;
  setName: string | null;
  condition: string;
  printing: string;
  language: string;
}

export function itemLabel(item: LabelledItem): string {
  const setPart = item.setName && !item.name.includes(item.setName) ? ` — ${item.setName}` : '';
  const qualifiers = [
    item.condition === 'SEALED' || item.condition === 'NA' ? null : item.condition,
    item.printing === 'NORMAL' ? null : item.printing.replace(/_/g, ' '),
    item.language === 'EN' ? null : item.language,
  ].filter(Boolean);
  return `${item.name}${setPart}${qualifiers.length > 0 ? ` · ${qualifiers.join(' ')}` : ''}`;
}

/** The Prisma select that `labelFromRow` reads. */
export const ITEM_LABEL_SELECT = {
  id: true,
  quantityOnHand: true,
  sku: {
    select: {
      condition: true,
      printing: true,
      language: true,
      catalogItem: { select: { name: true, setName: true } },
    },
  },
} as const;

export function labelFromRow(row: {
  sku: {
    condition: string;
    printing: string;
    language: string;
    catalogItem: { name: string; setName: string | null };
  };
}): string {
  return itemLabel({
    name: row.sku.catalogItem.name,
    setName: row.sku.catalogItem.setName,
    condition: row.sku.condition,
    printing: row.sku.printing,
    language: row.sku.language,
  });
}
