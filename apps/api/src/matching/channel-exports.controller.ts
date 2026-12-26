import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { RequireRole } from '../auth/decorators';
import { ChannelFilesService } from '../channels/channel-files.service';
import { ChannelExportsService } from './channel-exports.service';
import { cleanFilename } from './upload';
import { ReductionFileDto } from './matching.dto';

/**
 * A platform's own inventory exports, received and kept (TCGPlayer's pricing file).
 *
 * `POST` is what the browser extension calls, with an API key, the moment the
 * operator downloads an export in TCGPlayer's seller portal. Storing it moves
 * no stock; the comparison on the channel card is where anything is decided.
 */
@ApiTags('matching')
@Controller('channels/:id/exports')
export class ChannelExportsController {
  constructor(
    private readonly exports: ChannelExportsService,
    private readonly files: ChannelFilesService,
  ) {}

  @Post()
  @RequireRole('editor')
  @ApiOperation({
    summary: 'Receive an inventory export for this channel (the browser extension).',
    description:
      'The raw file as text/csv. It is parsed by the channel’s connector and refused if it is ' +
      'not that platform’s inventory export. Stored for a later comparison; nothing else ' +
      'changes. The newest ten per channel are kept.',
  })
  @ApiBody({ description: 'The raw export, as text/csv.', schema: { type: 'string' } })
  receive(
    @Param('id') channelInstanceId: string,
    @Query('filename') filename: string | undefined,
    @Req() request: FastifyRequest,
  ) {
    const content = request.body;
    if (!Buffer.isBuffer(content)) {
      throw new BadRequestException(
        'Send the export as the request body with Content-Type: text/csv.',
      );
    }
    return this.exports.store(
      channelInstanceId,
      { filename: cleanFilename(filename), content },
      'extension',
    );
  }

  /**
   * A platform's sales file (TCGPlayer's pull sheet), from the extension.
   *
   * The same import as the channel card's Manual sync upload — parsed, stored as an
   * inbound event and applied by the inbound worker, every sale keyed on its
   * order and SKU, so sending the same file twice records nothing twice. Editor
   * rather than the upload route's admin, because this is what the extension's
   * key can do: recording a sale moves stock no further than an editor's own
   * quantity edit can, and a key for the extension should not need to be an
   * admin's.
   */
  @Post('sales')
  @RequireRole('editor')
  @ApiOperation({
    summary: 'Receive a sales file for this channel (the browser extension).',
    description:
      'The raw file as text/csv — for TCGPlayer, the pull sheet. Refused if it is not that ' +
      'platform’s sales file. Each sale is applied once, however often the file arrives.',
  })
  @ApiBody({ description: 'The raw sales file, as text/csv.', schema: { type: 'string' } })
  receiveSales(
    @Param('id') channelInstanceId: string,
    @Query('filename') filename: string | undefined,
    @Req() request: FastifyRequest,
  ) {
    const content = request.body;
    if (!Buffer.isBuffer(content)) {
      throw new BadRequestException(
        'Send the sales file as the request body with Content-Type: text/csv.',
      );
    }
    return this.files.importFile(channelInstanceId, 'orders', {
      filename: cleanFilename(filename),
      content,
    });
  }

  @Post(':exportId/reductions')
  @RequireRole('editor')
  @ApiOperation({
    summary: 'Download a file that lowers the chosen listings on the platform.',
    description:
      'Built from the newest stored export, which must be under an hour old. Lowers each ' +
      'listing to what is for sale here, less copies held for pickup orders. Uploading the ' +
      'file twice takes the quantity off twice.',
  })
  async reductionFile(
    @Param('id') channelInstanceId: string,
    @Param('exportId') exportId: string,
    @Body() body: ReductionFileDto,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const file = await this.exports.reductionFile(channelInstanceId, exportId, body.listingIds);
    await reply
      .status(200)
      .header('Content-Type', file.contentType)
      .header('Content-Disposition', `attachment; filename="${cleanFilename(file.filename)}"`)
      .header('Cache-Control', 'no-store')
      .send(file.content);
  }

  @Get('status')
  @ApiOperation({
    summary: 'When this channel’s export was last received, and last compared.',
  })
  status(@Param('id') channelInstanceId: string) {
    return this.exports.status(channelInstanceId);
  }
}

/** Where an export can be sent — the extension's channel picker. */
@ApiTags('matching')
@Controller('exports')
export class ExportTargetsController {
  constructor(private readonly exports: ChannelExportsService) {}

  @Get('targets')
  @ApiOperation({
    summary: 'Enabled channels that take an inventory export (names and ids only).',
  })
  targets() {
    return this.exports.targets();
  }
}
