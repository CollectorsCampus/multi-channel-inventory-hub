import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { ChannelsModule } from '../channels/channels.module';
import { ConnectorsModule } from '../connectors/connectors.module';
import { InventoryModule } from '../inventory/inventory.module';
import { MatchingService } from './matching.service';
import { MatchingController } from './matching.controller';
import { ListingComparisonService } from './listing-comparison.service';
import { ChannelExportsService } from './channel-exports.service';
import { ChannelExportsController, ExportTargetsController } from './channel-exports.controller';

/**
 * Matching sits above both halves it joins: a channel (connectors) and the
 * catalogue, writing through the inventory module rather than around it. The
 * proposal is pure and the confirmation delegates; the one thing it keeps is a
 * platform's own exports (`ChannelExport`), which a comparison reads.
 */
@Module({
  imports: [CatalogModule, ChannelsModule, ConnectorsModule, InventoryModule],
  controllers: [MatchingController, ChannelExportsController, ExportTargetsController],
  providers: [MatchingService, ListingComparisonService, ChannelExportsService],
  exports: [MatchingService],
})
export class MatchingModule {}
