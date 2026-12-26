import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { CatalogIngestModule } from '../catalog/catalog-ingest.module';
import { ChannelsModule } from '../channels/channels.module';
import { ConnectorsModule } from '../connectors/connectors.module';
import { InventoryModule } from '../inventory/inventory.module';
import { SyncModule } from '../sync/sync.module';
import { MatchingService } from './matching.service';
import { MatchingController } from './matching.controller';
import { ListingComparisonService } from './listing-comparison.service';
import { ChannelExportsService } from './channel-exports.service';
import { ChannelExportsController, ExportTargetsController } from './channel-exports.controller';
import { SinglesImportService } from './singles-import.service';
import { SinglesImportController } from './singles-import.controller';

/**
 * Matching sits above both halves it joins: a channel (connectors) and the
 * catalogue, writing through the inventory module rather than around it. The
 * proposal is pure and the confirmation delegates; the one thing it keeps is a
 * platform's own exports (`ChannelExport`), which a comparison reads.
 */
@Module({
  imports: [
    CatalogModule,
    CatalogIngestModule,
    ChannelsModule,
    ConnectorsModule,
    InventoryModule,
    SyncModule,
  ],
  controllers: [
    MatchingController,
    ChannelExportsController,
    ExportTargetsController,
    SinglesImportController,
  ],
  providers: [
    MatchingService,
    ListingComparisonService,
    ChannelExportsService,
    SinglesImportService,
  ],
  exports: [MatchingService],
})
export class MatchingModule {}
