import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class PickupLineDto {
  @ApiProperty({ example: '716485', description: "TCGPlayer's product id." })
  @IsString()
  @Matches(/^[0-9]{1,12}$/)
  productId!: string;

  @ApiProperty({ example: 'Pokemon - ME: 30th Celebration: Gengar ex - Near Mint Holofoil' })
  @IsString()
  @MaxLength(300)
  name!: string;

  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  @Max(999)
  quantity!: number;

  @ApiProperty({ example: '$1.00' })
  @IsString()
  @MaxLength(20)
  unitPrice!: string;
}

export class PickupDto {
  @ApiProperty({ example: 'ABC12345-DEF456-7890A' })
  @IsString()
  @Matches(/^[A-Za-z0-9-]{6,40}$/)
  orderNumber!: string;

  @ApiProperty({ type: [PickupLineDto] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PickupLineDto)
  lines!: PickupLineDto[];
}

export class PreviewPickupDto extends PickupDto {
  @ApiProperty({ required: false, description: 'Omitted until it has been chosen.' })
  @IsOptional()
  @IsBoolean()
  prepaid?: boolean;
}

export class CreatePickupDto extends PickupDto {
  @ApiProperty({ description: 'TCGPlayer has already taken payment.' })
  @IsBoolean()
  prepaid!: boolean;
}
