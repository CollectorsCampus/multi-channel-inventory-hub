import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsString, MaxLength } from 'class-validator';
import { CurrentUser, RequireRole } from '../auth/decorators';
import type { AuthenticatedPrincipal } from '../auth/auth-provider.interface';
// A value import: Nest reads it to inject (rule 7).
import { SinglesImportService } from './singles-import.service';

export class ImportSinglesSetDto {
  @ApiProperty({ description: 'The export named by the plan.' })
  @IsString()
  @MaxLength(64)
  exportId!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(100)
  game!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(200)
  setName!: string;
}

/** TCGPlayer's singles, taken into the hub one set at a time. */
@ApiTags('matching')
@Controller('channels/:id/singles')
export class SinglesImportController {
  constructor(private readonly singles: SinglesImportService) {}

  @Get()
  @RequireRole('admin')
  @ApiOperation({ summary: 'Which singles in the latest export the hub does not have yet.' })
  plan(@Param('id') channelInstanceId: string) {
    return this.singles.plan(channelInstanceId);
  }

  @Post()
  @RequireRole('admin')
  @ApiOperation({
    summary: 'Take one set’s singles into stock and link them.',
    description:
      'Items the hub did not hold get TCGPlayer’s count. Items it already holds are linked ' +
      'and keep theirs. Nothing is listed anywhere else.',
  })
  importSet(
    @Param('id') channelInstanceId: string,
    @Body() body: ImportSinglesSetDto,
    @CurrentUser() user: AuthenticatedPrincipal,
  ) {
    return this.singles.importSet(channelInstanceId, body, user.userId);
  }
}
