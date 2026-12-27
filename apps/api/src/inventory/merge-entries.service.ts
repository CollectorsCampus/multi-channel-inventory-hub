import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { readLines } from '../pickups/pickup-lines';

/**
 * Folding one inventory entry into another, when the operator says the two are
 * the same physical card.
 *
 * The catalogue merge cannot do this. It refuses a duplicate that has stock
 * history, and the game merge refuses a collector number two products share
 * (TCGPlayer gives a first and second edition the same one). Here the operator
 * names both entries, so nothing is matched or guessed, and the printing may
 * differ: a source that records no finish filed a foil-only card as NORMAL.
 *
 * **No quantity moves.** The entry being removed must hold nothing and be on no
 * channel, so all it has left is history, and that moves to the entry kept.
 */

export interface MergeEntriesReport {
  keptId: string;
  removedId: string;
  movedMovements: number;
  /** True when the removed entry's catalogue item had nothing else on it. */
  removedCatalogItem: boolean;
}

const ENTRY = {
  id: true,
  quantityOnHand: true,
  reserveQuantity: true,
  version: true,
  _count: { select: { allocations: true } },
  sku: {
    select: {
      id: true,
      condition: true,
      language: true,
      catalogItem: {
        select: {
          id: true,
          name: true,
          externalRefs: { select: { source: true } },
          _count: { select: { skus: true } },
        },
      },
    },
  },
} as const;

@Injectable()
export class MergeEntriesService {
  private readonly logger = new Logger(MergeEntriesService.name);

  constructor(private readonly prisma: PrismaService) {}

  async merge(keepId: string, removeId: string): Promise<MergeEntriesReport> {
    if (keepId === removeId) {
      throw new BadRequestException('An entry cannot be merged into itself.');
    }

    const [keep, remove] = await Promise.all(
      [keepId, removeId].map((id) =>
        this.prisma.inventoryItem.findUnique({ where: { id }, select: ENTRY }),
      ),
    );
    if (!keep) throw new NotFoundException(`Inventory entry ${keepId} not found.`);
    if (!remove) throw new NotFoundException(`Inventory entry ${removeId} not found.`);

    const name = remove.sku.catalogItem.name;
    if (remove.quantityOnHand !== 0 || remove.reserveQuantity !== 0) {
      throw new BadRequestException(
        `"${name}" still holds stock (${remove.quantityOnHand} on hand, ` +
          `${remove.reserveQuantity} reserved). Set both to 0 first, and add the cards to the ` +
          `entry you are keeping.`,
      );
    }
    if (remove._count.allocations > 0) {
      throw new BadRequestException(
        `"${name}" is still on a channel. Open it and use "Stop selling here" first.`,
      );
    }
    if (keep.sku.condition !== remove.sku.condition || keep.sku.language !== remove.sku.language) {
      throw new BadRequestException(
        'These are a different condition or language, so they are not the same stock.',
      );
    }

    // The catalogue item goes too only when this entry was all it had.
    const from = remove.sku.catalogItem;
    const into = keep.sku.catalogItem;
    const removesCatalogItem = from.id !== into.id && from._count.skus === 1;
    if (removesCatalogItem) {
      const shared = from.externalRefs
        .map((ref) => ref.source)
        .filter((source) => into.externalRefs.some((ref) => ref.source === source));
      if (shared.length > 0) {
        throw new BadRequestException(
          `Both have their own ${[...new Set(shared)].join(', ')} id, so that catalogue lists ` +
            `them as two products (a different edition or printing, for example).`,
        );
      }
    }

    const pickups = await this.prisma.pickupOrder.findMany({
      where: { status: { in: ['creating', 'open', 'completing'] } },
      select: { orderNumber: true, lines: true },
    });
    const waiting = pickups.find((pickup) =>
      readLines(pickup.lines).some((line) => line.inventoryItemId === removeId),
    );
    if (waiting) {
      throw new BadRequestException(
        `"${name}" is on pickup order ${waiting.orderNumber}, which is not finished. ` +
          `Check it out or cancel it first.`,
      );
    }

    const movedMovements = await this.prisma.$transaction(async (tx) => {
      // Stock or a channel may have arrived since the checks above.
      const claimed = await tx.inventoryItem.updateMany({
        where: { id: removeId, version: remove.version, quantityOnHand: 0, reserveQuantity: 0 },
        data: { version: { increment: 1 } },
      });
      const listed = await tx.channelAllocation.count({ where: { inventoryItemId: removeId } });
      if (claimed.count !== 1 || listed > 0) {
        throw new ConflictException(`"${name}" changed while merging. Try again.`);
      }

      const movements = await tx.stockMovement.findMany({
        where: { inventoryItemId: removeId },
        select: { id: true, note: true },
      });
      for (const movement of movements) {
        // Each row's resulting figure belongs to the old entry, so it says so.
        const origin = `from merged entry "${name}"`;
        await tx.stockMovement.update({
          where: { id: movement.id },
          data: {
            inventoryItemId: keepId,
            note: movement.note ? `${movement.note} · ${origin}` : origin,
          },
        });
      }

      await tx.alert.updateMany({
        where: { inventoryItemId: removeId },
        data: { inventoryItemId: keepId },
      });

      await tx.inventoryItem.delete({ where: { id: removeId } });
      await tx.sku.delete({ where: { id: remove.sku.id } });

      if (removesCatalogItem) {
        // Its ids move across, so a later intake from that source finds this card.
        await tx.catalogExternalRef.updateMany({
          where: { catalogItemId: from.id },
          data: { catalogItemId: into.id },
        });
        await tx.catalogItem.delete({ where: { id: from.id } });
      }

      return movements.length;
    });

    this.logger.log(
      `Merged inventory entry ${removeId} ("${name}") into ${keepId} ("${into.name}"): ` +
        `${movedMovements} movement(s) moved.`,
    );
    return {
      keptId: keepId,
      removedId: removeId,
      movedMovements,
      removedCatalogItem: removesCatalogItem,
    };
  }
}
