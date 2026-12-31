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
  @ApiPropertyOptional({ description: 'Optional street/address refinement' })
  @IsOptional() @IsString() @MaxLength(300) addressText?: string;
}

/**
 * Draft create/update — every composer field optional; the server is the
 * autosave target so unfinished work survives device loss. Publish-time
 * validation happens in `publish()`, not here.
 */
export class DraftIntelDto {
  @ApiPropertyOptional({ enum: IntelReportType }) @IsOptional() @IsEnum(IntelReportType) reportType?: IntelReportType;
  @ApiPropertyOptional() @IsOptional() @IsUUID() categoryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() subcategoryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) title?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() countryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() adminAreaId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() localityId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() landmarkId?: string;
  @ApiPropertyOptional() @IsOptional() @IsLongitude() lng?: number;
  @ApiPropertyOptional() @IsOptional() @IsLatitude() lat?: number;
  @ApiPropertyOptional() @IsOptional() @IsLongitude() restrictedLng?: number;
  @ApiPropertyOptional() @IsOptional() @IsLatitude() restrictedLat?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() eventAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() anonymousDisplay?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 5) language?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) addressText?: string;
}

export class UpdateIntelDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) title?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(20, 2000) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) addressText?: string;
}

export class LifecycleDto {
  @ApiPropertyOptional({ description: 'Reason recorded in revision history' })
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}
