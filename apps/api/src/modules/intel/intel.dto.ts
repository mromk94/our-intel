import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IntelReportType } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsLatitude,
  IsLongitude,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
} from 'class-validator';

export class CreateIntelDto {
  @ApiPropertyOptional({ enum: IntelReportType, default: 'OBSERVATION' })
  @IsOptional()
  @IsEnum(IntelReportType)
  reportType?: IntelReportType;

  @ApiPropertyOptional() @IsOptional() @IsUUID() categoryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() subcategoryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) title?: string;

  @ApiProperty({ minLength: 20 })
  @IsString()
  @Length(20, 2000)
  description!: string;

  @ApiProperty() @IsUUID() countryId!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() adminAreaId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() localityId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() landmarkId?: string;

  @ApiProperty({ description: 'Longitude of the public (displayed) location' })
  @IsLongitude()
  lng!: number;

  @ApiProperty() @IsLatitude() lat!: number;

  @ApiPropertyOptional({ description: 'Precise private coordinates — restricted access only' })
  @IsOptional()
  @IsLongitude()
  restrictedLng?: number;

  @ApiPropertyOptional() @IsOptional() @IsLatitude() restrictedLat?: number;

  @ApiPropertyOptional({ format: 'date-time' }) @IsOptional() @IsString() eventAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() anonymousDisplay?: boolean;
  @ApiPropertyOptional({ default: 'en' }) @IsOptional() @IsString() @Length(2, 5) language?: string;
}

export class UpdateIntelDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) title?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(20, 2000) description?: string;
}
