import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import type { FastifyRequest } from 'fastify';
import { USER_ROLES, roleAtLeast, type UserRole } from '@hub/db';
import { CurrentUser } from './decorators';
import { ApiKeyService } from './api-key.service';
import type { AuthenticatedPrincipal } from './auth-provider.interface';

export class CreateApiKeyDto {
  @ApiProperty({ example: 'TCGPlayer browser extension', maxLength: 80 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name!: string;

  @ApiPropertyOptional({
    enum: USER_ROLES,
    description: 'What the key may do. Defaults to editor; never above your own role.',
  })
  @IsOptional()
  @IsIn(USER_ROLES)
  role?: UserRole;
}

/**
 * Your own API keys — for the browser extension and any other automation.
 *
 * Managed only from a signed-in browser session, never with a key: a key that
 * can mint keys turns one leaked secret into as many as the holder wants, and
 * revoking the leaked one would no longer end it.
 */
@ApiTags('auth')
@Controller('auth/api-keys')
export class ApiKeysController {
  constructor(private readonly keys: ApiKeyService) {}

  @Get()
  @ApiOperation({ summary: 'List your API keys (never their secrets).' })
  async list(@CurrentUser() principal: AuthenticatedPrincipal, @Req() request: FastifyRequest) {
    requireSession(request);
    const rows = await this.keys.listFor(principal.userId);
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      prefix: row.prefix,
      role: row.role,
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
      expiresAt: row.expiresAt?.toISOString() ?? null,
      revokedAt: row.revokedAt?.toISOString() ?? null,
    }));
  }

  @Post()
  @ApiOperation({
    summary: 'Create an API key. The secret is in this response and nowhere else, ever.',
  })
  async create(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Req() request: FastifyRequest,
    @Body() body: CreateApiKeyDto,
  ) {
    requireSession(request);
    const role: UserRole = body.role ?? 'editor';
    if (!roleAtLeast(principal.role, role)) {
      throw new BadRequestException(
        `A key cannot do more than you can: you are ${principal.role}, not ${role}.`,
      );
    }

    const created = await this.keys.create({
      name: body.name.trim(),
      role,
      userId: principal.userId,
      ownerRole: principal.role,
    });

    return { id: created.id, prefix: created.prefix, role, key: created.plaintext };
  }

  @Delete(':keyId')
  @ApiOperation({ summary: 'Revoke one of your API keys. Takes effect on its next use.' })
  async revoke(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Req() request: FastifyRequest,
    @Param('keyId') keyId: string,
  ) {
    requireSession(request);
    if (!(await this.keys.revokeOwn(keyId, principal.userId))) {
      throw new NotFoundException('No such key of yours.');
    }
    return { ok: true };
  }
}

/** The guard records a session's CSRF token; a Bearer key never has one. */
function requireSession(request: FastifyRequest): void {
  if (!request.sessionCsrfToken) {
    throw new ForbiddenException('API keys are managed from a signed-in browser, not with a key.');
  }
}
