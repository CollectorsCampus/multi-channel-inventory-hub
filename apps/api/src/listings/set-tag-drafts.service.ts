import { BadRequestException, Injectable } from '@nestjs/common';
import { hasCapability } from '@hub/connector-sdk';
import { PrismaService } from '../prisma/prisma.service';
import { ChannelContextFactory } from '../connectors/channel-context.service';
import { MinIntervalLimiter, intervalFor } from '../catalog/rate-limiter';
import { parseListingDefaults } from '../channels/listing-defaults';
import { draftSetTagRules, type DraftSet, type SetTagDraft } from './set-tag-drafts';

const PAGE_SIZE = 250;
const MAX_PAGES = 100;
/** Every tag, not the first few hundred: a missed one would be drafted as new. */
const ALL_TAGS = 10_000;

/**
 * Reads what {@link draftSetTagRules} needs: the sets held, the tags their
 * listings carry and the store's tag list. Writes nothing, here or on the store.
 */
@Injectable()
export class SetTagDraftsService {
  private readonly limiter = new MinIntervalLimiter();

  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChannelContextFactory,
  ) {}

  async draft(channelInstanceId: string): Promise<SetTagDraft[]> {
    const { connector, ctx, displayName } = await this.channels.resolve(channelInstanceId);

    if (!hasCapability(connector.capabilities, 'listing.tags')) {
      throw new BadRequestException(
        `${connector.displayName} does not report the tags "${displayName}" uses.`,
      );
    }

    const channel = await this.prisma.channelInstance.findUniqueOrThrow({
      where: { id: channelInstanceId },
      select: { listingDefaults: true },
    });
    const defaults = parseListingDefaults(channel.listingDefaults);
    const rules = defaults.tagRules ?? [];

    const vocabulary = await connector.listTags!(ctx, { limit: ALL_TAGS });

    // Every variant of a product reports the product's tags.
    const tagsById = new Map<string, readonly string[]>();
    if (hasCapability(connector.capabilities, 'listing.enumerate')) {
      let cursor: string | undefined;
      let pages = 0;
      do {
        if (++pages > MAX_PAGES) {
          throw new BadRequestException(
            `The store has more than ${MAX_PAGES * PAGE_SIZE} listings, more than one draft reads.`,
          );
        }
        const page = await this.limiter.run(connector.key, intervalFor(connector.rateLimit), () =>
          connector.enumerateListings!(ctx, {
            limit: PAGE_SIZE,
            ...(cursor !== undefined ? { cursor } : {}),
          }),
        );
        for (const listing of page.listings) {
          if (listing.tags) tagsById.set(listing.externalListingId, listing.tags);
        }
        cursor = page.nextCursor;
      } while (cursor !== undefined);
    }

    const items = await this.prisma.inventoryItem.findMany({
      where: { sku: { catalogItem: { setName: { not: null } } } },
      select: {
        sku: { select: { catalogItem: { select: { setName: true, game: true } } } },
        allocations: {
          where: { channelInstanceId },
          select: { externalListingId: true },
        },
      },
    });

    const sets = new Map<string, DraftSet & { listingTags: Array<readonly string[]> }>();
    for (const item of items) {
      const { setName, game } = item.sku.catalogItem;
      if (!setName) continue;

      const set = sets.get(setName) ?? { setName, game, items: 0, listingTags: [] };
      set.items += 1;
      for (const { externalListingId } of item.allocations) {
        const tags = externalListingId ? tagsById.get(externalListingId) : undefined;
        if (tags) set.listingTags.push(tags);
      }
      sets.set(setName, set);
    }

    return draftSetTagRules({
      sets: [...sets.values()],
      vocabulary,
      otherTags: [
        ...(defaults.tags ?? []),
        ...rules.filter((rule) => rule.match !== 'set').map((rule) => rule.tag),
      ],
      covered: new Set(rules.filter((rule) => rule.match === 'set').map((rule) => rule.value)),
    });
  }
}
