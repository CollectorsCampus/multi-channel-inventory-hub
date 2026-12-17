import { BadRequestException, Body, Controller, Param, Post, Query, Req } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { CurrentUser, RequireRole } from '../auth/decorators';
import type { AuthenticatedPrincipal } from '../auth/auth-provider.interface';
import { MatchingService } from './matching.service';
import { ListingComparisonService } from './listing-comparison.service';
import { ChannelExportsService } from './channel-exports.service';
import { ConfirmMatchesDto, CrossLinkDto, LinkItemDto, ProposeMatchesDto } from './matching.dto';
import { cleanFilename, parseScope } from './upload';

/**
 * Linking a channel's existing listings to the ledger (§7).
 *
 * `POST` for proposing as well as confirming, although proposing changes nothing.
 * It takes a body rather than a query string because it names a set and a source
 * and pages through a channel, and it can spend real time doing it — a `GET` that
 * downloads a set file and walks a Shopify page is not the cacheable, idempotent
 * read a `GET` promises to be.
 */
@ApiTags('matching')
@Controller('channels/:id/match')
export class MatchingController {
  constructor(
    private readonly matching: MatchingService,
    private readonly comparison: ListingComparisonService,
    private readonly exports: ChannelExportsService,
  ) {}

  @Post('propose')
  @RequireRole('editor')
  @ApiOperation({
    summary: 'Propose links between this channel’s existing listings and one set.',
    description:
      'Proposes only; nothing is written. Listings that already have an allocation on this ' +
      'channel are skipped. A tie between candidates is reported as ambiguous rather than ' +
      'resolved, so the operator decides.',
  })
  propose(@Param('id') channelInstanceId: string, @Body() body: ProposeMatchesDto) {
    return this.matching.propose({ channelInstanceId, ...body });
  }

  @Post('unlinked')
  @RequireRole('editor')
  @ApiOperation({
    summary: 'List every listing on this channel that nothing in the hub is linked to.',
    description:
      'Reads the whole channel and nothing is written. A listing counts as linked when an ' +
      'allocation on this channel carries its id. Each row says whether its seller SKU is a ' +
      'code this hub wrote — a link that was lost, which re-matching recovers with certainty. ' +
      'POST because a full scan takes real time and spends the channel’s rate limit.',
  })
  unlinked(@Param('id') channelInstanceId: string) {
    return this.matching.unlinked(channelInstanceId);
  }

  @Post('confirm')
  @RequireRole('editor')
  @ApiOperation({
    summary: 'Apply confirmed links.',
    description:
      'Each link is independent: one failure is reported and the rest still land. ' +
      'Re-confirming an identical link is a no-op. Creates the catalog item, SKU and ' +
      'inventory row if they do not exist, with no stock — linking is identity, not intake. ' +
      'Set writeSkuToChannel to also stamp the catalog id onto the channel listing, which ' +
      'overwrites the seller SKU already there.',
  })
  confirm(
    @Param('id') channelInstanceId: string,
    @Body() body: ConfirmMatchesDto,
    @CurrentUser() user: AuthenticatedPrincipal,
  ) {
    return this.matching.confirm(channelInstanceId, body.links, {
      ...(body.writeSkuToChannel !== undefined
        ? { writeSkuToChannel: body.writeSkuToChannel }
        : {}),
      actorUserId: user.userId,
    });
  }

  /**
   * Compare the platform's own inventory export against the ledger.
   *
   * For a channel with no API to enumerate — TCGPlayer — this is how listings
   * the hub does not drive yet are found. Reads only: the body is the raw
   * export, sent as `text/csv` exactly as `/channels/:id/import` takes it.
   */
  @Post('cross-link')
  @RequireRole('editor')
  @ApiOperation({
    summary: 'Find this channel’s listings for items already linked on another channel.',
    description:
      'Nothing is written. Reads every listing this channel reports, skips those already ' +
      'linked, and proposes one per item linked on fromChannelId but not here — ambiguous ' +
      'where two listings or two items tie. Each listing carries the channel’s current ' +
      'quantity where it can report one, because linking replaces it with the hub’s count.',
  })
  crossLink(@Param('id') channelInstanceId: string, @Body() body: CrossLinkDto) {
    return this.comparison.crossLink(channelInstanceId, body.fromChannelId);
  }

  @Post('compare')
  @RequireRole('editor')
  @ApiOperation({
    summary: 'Compare an uploaded inventory export with the ledger, and propose links.',
    description:
      'Nothing is written. Each row comes back linked (with both quantities), proposed (one ' +
      'exact-name candidate), ambiguous (several) or unmatched; plus ledger items in stock that ' +
      'the file does not list. scope=non-singles (the default) keeps sealed product and goods ' +
      'with no condition.',
  })
  @ApiBody({ description: 'The raw export, as text/csv.', schema: { type: 'string' } })
  compare(
    @Param('id') channelInstanceId: string,
    @Query('scope') scope: string | undefined,
    @Query('filename') filename: string | undefined,
    @Req() request: FastifyRequest,
  ) {
    const resolved = parseScope(scope);

    const content = request.body;
    if (!Buffer.isBuffer(content)) {
      throw new BadRequestException(
        'Send the export as the request body with Content-Type: text/csv.',
      );
    }

    // Kept as well as compared, so the card can say when this last ran and the
    // same file can be compared again without another upload.
    return this.exports.uploadAndCompare(
      channelInstanceId,
      { filename: cleanFilename(filename), content },
      resolved,
    );
  }

  @Post('compare/latest')
  @RequireRole('editor')
  @ApiOperation({
    summary: 'Compare the newest export the hub has received for this channel.',
    description:
      'The same report as compare, for an export already stored — one the browser extension ' +
      'sent, or an earlier upload. Nothing is written except the time it was compared.',
  })
  compareLatest(@Param('id') channelInstanceId: string, @Query('scope') scope: string | undefined) {
    return this.exports.compareLatest(channelInstanceId, parseScope(scope));
  }

  @Post('link-item')
  @RequireRole('editor')
  @ApiOperation({
    summary: 'Link a channel listing to an inventory item the hub already holds.',
    description:
      'For an item with no catalog reference to re-verify through confirm — a playmat entered ' +
      'by name. Same refusals as confirm: a listing already driven by another item, or an item ' +
      'already driving another listing on this channel. Credits no stock.',
  })
  linkItem(
    @Param('id') channelInstanceId: string,
    @Body() body: LinkItemDto,
    @CurrentUser() user: AuthenticatedPrincipal,
  ) {
    return this.matching.linkItem(
      channelInstanceId,
      {
        externalListingId: body.externalListingId,
        inventoryItemId: body.inventoryItemId,
        ...(body.price !== undefined ? { price: body.price } : {}),
      },
      user.userId,
    );
  }
}
