import { Module } from '@nestjs/common';
import { ConnectorsModule } from '../connectors/connectors.module';
import { InventoryModule } from '../inventory/inventory.module';
import { ListingCreationService } from './listing-creation.service';
import { ListingImagesService } from './listing-images.service';
import { ListingAttributesService } from './listing-attributes.service';
import { ListingsController } from './listings.controller';
import { SinglesListingService } from './singles-listing.service';
import { SetTagDraftsService } from './set-tag-drafts.service';
import { ListingRulesRunService } from './listing-rules-run.service';
import { ListingRulesWorker } from './listing-rules.worker';

/**
 * Its own module rather than part of `MatchingModule`, although the two are
 * neighbours: matching links listings that exist, this makes ones that do not.
 * Sharing a module would mean sharing `CatalogModule`, which creation does not
 * need — it reads the catalog item the ledger already points at rather than
 * asking a source anything, which is what lets it work for a card no catalogue
 * carries.
 */
@Module({
  imports: [ConnectorsModule, InventoryModule],
  controllers: [ListingsController],
  providers: [
    ListingCreationService,
    ListingImagesService,
    ListingAttributesService,
    SinglesListingService,
    SetTagDraftsService,
    ListingRulesRunService,
    ListingRulesWorker,
  ],
  exports: [ListingCreationService],
})
export class ListingsModule {}
