import { Controller, HttpCode, HttpStatus, Param, Post, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequireRole } from '../auth/decorators';
import { CatalogSourceRegistry } from '../catalog/catalog-source-registry.service';
import { RepriceQueue } from '../queue/reprice-queue.service';
import { RepriceService, assertPricedSourcesAvailable } from './reprice.service';

/**
 * Repricing (§6-adjacent): market prices in, asking prices out.
 *
 * The sweep runs nightly on its own (`REPRICE_CRON`); the POST here asks for
 * one now. Both run on the queue, not in the request: a few thousand listings
 * take longer than a proxy waits, and the GET says how it went.
 */
@ApiTags('pricing')
@Controller('pricing')
export class PricingController {
  constructor(
    private readonly reprice: RepriceService,
    private readonly registry: CatalogSourceRegistry,
    private readonly queue: RepriceQueue,
  ) {}

  @Post('sweep')
  @RequireRole('admin')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Pull current market prices and reprice under each channel’s policy, now.',
    description:
      'Fetches prices for every allocated item, auto-applies moves within each channel’s ' +
      'threshold, and queues the rest for review. Runs in the background; the nightly ' +
      'schedule runs the same code.',
  })
  async sweep() {
    assertPricedSourcesAvailable(this.registry);
    await this.queue.enqueueSweepNow();
    return this.sweepStatus();
  }

  @Get('sweep')
  @RequireRole('editor')
  @ApiOperation({ summary: 'Whether a sweep is running, and how the last one went.' })
  async sweepStatus() {
    return { running: await this.queue.isSweeping(), last: await this.reprice.lastSweep() };
  }

  @Get('rarities')
  @RequireRole('editor')
  @ApiOperation({ summary: 'Rarities of the items on channels, for per-rarity minimums.' })
  async rarities() {
    return this.reprice.listRarities();
  }

  @Get('proposals')
  @RequireRole('viewer')
  @ApiOperation({
    summary: 'Price changes awaiting review.',
    description:
      'Moves larger than a channel’s auto-apply threshold. Each names the product and shows ' +
      'current, proposed and market figures with how the number was arrived at.',
  })
  proposals() {
    return this.reprice.listProposals();
  }

  @Post('proposals/:id/apply')
  @RequireRole('editor')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Apply one proposed price: write it and push it to the channel.' })
  async apply(@Param('id') id: string): Promise<void> {
    await this.reprice.applyProposal(id);
  }

  @Post('proposals/:id/dismiss')
  @RequireRole('editor')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Dismiss one proposal.',
    description:
      'Not remembered: the next sweep re-proposes the same change if the market still says so.',
  })
  async dismiss(@Param('id') id: string): Promise<void> {
    await this.reprice.dismissProposal(id);
  }
}
