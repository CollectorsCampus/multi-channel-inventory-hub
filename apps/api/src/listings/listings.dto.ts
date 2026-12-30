import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
  IsBoolean,
} from 'class-validator';
import { MAX_ITEMS } from './listing-creation.service';
import { MAX_RUN_LISTINGS } from './listing-rules-run.service';
import { IntakeDto } from '../inventory/inventory.dto';

/**
 * One custom field to set, as the channel described it.
 *
 * Deliberately not validated beyond shape and length. The core has no way to
 * know what a valid value looks like — on Shopify it is a metaobject id — and a
 * guess here would reject the correct answer.
 */
export class ListingMetafieldDto {
  @ApiProperty({ enum: ['product', 'variant'] })
  @IsIn(['product', 'variant'])
  owner!: 'product' | 'variant';

  @ApiProperty({ example: 'custom' })
  @IsString()
  @MaxLength(100)
  namespace!: string;

  @ApiProperty({ example: 'game' })
  @IsString()
  @MaxLength(100)
  key!: string;

  @ApiProperty({ example: 'metaobject_reference' })
  @IsString()
  @MaxLength(100)
  type!: string;

  @ApiProperty({ example: 'gid://shopify/Metaobject/141624803381' })
  @IsString()
  @MaxLength(2000)
  value!: string;
}

export class PushListingImagesDto {
  @ApiProperty({
    type: [String],
    description:
      'Ledger items whose listing images to replace, chosen by the operator from ' +
      'GET .../listings/images/pending. Replacement is destructive of the old image, so ' +
      'this is never a filter.',
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MAX_ITEMS)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  inventoryItemIds!: string[];
}

export class BackfillAttributesDto {
  @ApiProperty({
    type: [String],
    description:
      'Ledger items whose listings should receive their rules’ tags and custom fields, chosen ' +
      'from GET .../listings/attributes/pending. Nothing is removed and no existing custom ' +
      'field is overwritten — but it writes to a live storefront, so this is explicit ids ' +
      'rather than a filter.',
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MAX_ITEMS)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  inventoryItemIds!: string[];
}

export class CreateListingsDto {
  @ApiProperty({
    type: [String],
    description:
      'Ledger items to list, chosen by the operator. Never a filter or a whole import — a ' +
      '1,333-row import must not become 1,333 storefront products.',
  })
  @IsArray()
  @ArrayNotEmpty()
  // The service refuses an oversized run too, and says so in the operator's
  // terms. This is here so the body is bounded before anything reads it.
  @ArrayMaxSize(MAX_ITEMS)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  inventoryItemIds!: string[];

  @ApiPropertyOptional({
    type: [String],
    description:
      "Applied verbatim to products this run creates. **Never derived**: the store's " +
      'collections are keyed on exact tags, so a guessed tag produces a product that is ' +
      'visible in the admin and in no collection. Empty means no tags.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(255, { each: true })
  tags?: string[];

  @ApiPropertyOptional({
    type: [ListingMetafieldDto],
    description:
      'Custom fields to set on products this run creates, chosen from GET .../listings/metafields. ' +
      'Applied verbatim: the value is the channel’s own identifier and means nothing here.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(25)
  @ValidateNested({ each: true })
  @Type(() => ListingMetafieldDto)
  metafields?: ListingMetafieldDto[];

  @ApiPropertyOptional({
    example: 'gid://shopify/TaxonomyCategory/ae-2-2-3-2',
    description:
      "The channel's own product classification, applied verbatim. Usually required by the " +
      'metafields: most definitions are conditional on a category, and a product without one ' +
      'has every metafield rejected. Take it from requiresCategory on the chosen fields.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  category?: string;

  @ApiPropertyOptional({ description: 'Publisher or brand. Applied verbatim.' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  vendor?: string;

  @ApiPropertyOptional({
    default: 'Condition',
    description: 'What distinguishes variants of one card on this channel.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  optionName?: string;
}

/**
 * Take stock in and list it here, in one call.
 *
 * `IntakeDto`'s fields are inherited rather than restated, so the two paths
 * cannot drift on what identifies a card. The listing half is every field
 * `CreateListingsDto` has except the selection — the item is the one just
 * taken in — and every one is optional, because a channel that has declared
 * listing defaults has already answered them.
 */
export class IntakeAndListDto extends IntakeDto {
  @ApiPropertyOptional({
    type: [String],
    description: "Overrides the channel's default tags. Omit to use them; [] for no tags.",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(255, { each: true })
  tags?: string[];

  @ApiPropertyOptional({ type: [ListingMetafieldDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(25)
  @ValidateNested({ each: true })
  @Type(() => ListingMetafieldDto)
  metafields?: ListingMetafieldDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  category?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  vendor?: string;

  @ApiPropertyOptional({ default: 'Condition' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  optionName?: string;

  @ApiPropertyOptional({
    description:
      'What to sell it for, in **cents**. Recorded on the allocation and sent at creation, so ' +
      'the listing never appears as a $0 draft. Distinct from costBasis, which is what the ' +
      'card cost you. Omitted leaves the price alone.',
    minimum: 0,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  price?: number;
}

export class ListTagsQueryDto {
  @ApiPropertyOptional({ description: 'Most tags to return.', default: 10000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number;
}

export class RunSinglesDto {
  @ApiProperty({ description: 'From the check.' })
  @IsString()
  @MaxLength(64)
  planId!: string;

  @ApiProperty({ description: 'Where this batch starts.' })
  @IsInt()
  @Min(0)
  from!: number;

  @ApiProperty({ description: 'Put them on sale, rather than leaving drafts.' })
  @IsBoolean()
  publish!: boolean;
}

export class StartRuleRunDto {
  @ApiPropertyOptional({
    type: [String],
    description: 'Only these ledger items. Omit for every listing the rules give something to.',
  })
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MAX_RUN_LISTINGS)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  inventoryItemIds?: string[];
}
