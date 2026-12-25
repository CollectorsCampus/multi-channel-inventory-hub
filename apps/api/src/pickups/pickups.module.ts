import { Module } from '@nestjs/common';
import { ConnectorsModule } from '../connectors/connectors.module';
import { InventoryModule } from '../inventory/inventory.module';
import { ListingsModule } from '../listings/listings.module';
import { SyncModule } from '../sync/sync.module';
import { PickupsController } from './pickups.controller';
import { PickupService } from './pickup.service';

/**
 * Sits above listing creation and the sync engine. The inbound worker's half —
 * not counting a completed pickup twice — is a function in this folder that
 * takes Prisma, so `SyncModule` does not import this one back.
 */
@Module({
  imports: [ConnectorsModule, InventoryModule, ListingsModule, SyncModule],
  controllers: [PickupsController],
  providers: [PickupService],
})
export class PickupsModule {}
