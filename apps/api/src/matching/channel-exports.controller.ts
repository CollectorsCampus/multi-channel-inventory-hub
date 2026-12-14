import { BadRequestException, Controller, Get, Param, Post, Query, Req } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { RequireRole } from '../auth/decorators';
import { ChannelExportsService } from './channel-exports.service';
import { cleanFilename } from './upload';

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
  constructor(private readonly exports: ChannelExportsService) {}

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
