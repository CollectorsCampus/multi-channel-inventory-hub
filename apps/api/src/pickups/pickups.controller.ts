import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedPrincipal } from '../auth/auth-provider.interface';
import { CurrentUser, RequireRole } from '../auth/decorators';
import { PickupService } from './pickup.service';
import { CreatePickupDto, PreviewPickupDto } from './pickups.dto';

/**
 * In-store pickup orders from a marketplace, turned into draft orders on the
 * shop. Called by the browser extension with an editor API key. `:id` is the
 * marketplace (TCGPlayer) channel.
 *
 * Only an order number and its product lines are accepted — never a customer's
 * name or address.
 */
@ApiTags('pickups')
@Controller('channels/:id/pickups')
export class PickupsController {
  constructor(private readonly pickups: PickupService) {}

  @Post('preview')
  @RequireRole('editor')
  @ApiOperation({ summary: 'What each line of a pickup order would become. Changes nothing.' })
  preview(@Param('id') channelInstanceId: string, @Body() body: PreviewPickupDto) {
    return this.pickups.preview(channelInstanceId, body);
  }

  @Post()
  @RequireRole('editor')
  @ApiOperation({
    summary: 'Create the draft order, record the sales, and complete it if prepaid.',
    description: 'One draft per order number; asking again returns the existing one.',
  })
  create(
    @Param('id') channelInstanceId: string,
    @Body() body: CreatePickupDto,
    @CurrentUser() user: AuthenticatedPrincipal,
  ) {
    return this.pickups.create(channelInstanceId, body, user.userId);
  }

  @Get()
  @RequireRole('editor')
  @ApiOperation({ summary: 'Pickup orders not yet checked out.' })
  list(@Param('id') channelInstanceId: string) {
    return this.pickups.listOpen(channelInstanceId);
  }

  @Delete(':pickupId')
  @RequireRole('editor')
  @ApiOperation({ summary: 'Cancel an unclaimed pickup: delete its draft and return the stock.' })
  cancel(
    @Param('id') channelInstanceId: string,
    @Param('pickupId') pickupId: string,
    @CurrentUser() user: AuthenticatedPrincipal,
  ) {
    return this.pickups.cancel(channelInstanceId, pickupId, user.userId);
  }
}
