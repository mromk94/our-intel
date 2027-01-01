import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ConnectAgentStatus, ConnectAgentType, ConnectPermissionLevel } from '@prisma/client';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEnum, IsInt, IsObject,
  IsOptional, IsString, IsUUID, Max, MaxLength, Min,
} from 'class-validator';

export class CreateAgentDto {
  @ApiProperty() @IsString() @MaxLength(120) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @ApiPropertyOptional({ default: 'custom' }) @IsOptional() @IsString() @MaxLength(60) provider?: string;
  @ApiPropertyOptional({ enum: ConnectAgentType }) @IsOptional() @IsEnum(ConnectAgentType) agentType?: ConnectAgentType;
}

export class UpdateAgentDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string;
}

export class AgentStatusDto {
  @ApiProperty({ enum: ConnectAgentStatus }) @IsEnum(ConnectAgentStatus) status!: ConnectAgentStatus;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class ConnectAgentToUserDto {
  @ApiProperty() @IsUUID() agentId!: string;
  @ApiPropertyOptional({ default: 'standard' }) @IsOptional() @IsString() @MaxLength(40) permissionProfile?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) @ArrayMaxSize(40) scopes?: string[];
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(365) expiresInDays?: number;
}

export class PermissionItemDto {
  @ApiProperty() @IsString() @MaxLength(60) key!: string;
  @ApiPropertyOptional({ enum: ConnectPermissionLevel }) @IsOptional() @IsEnum(ConnectPermissionLevel) level?: ConnectPermissionLevel;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() approvalRequired?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() enabled?: boolean;
}

export class UpdatePermissionsDto {
  @ApiProperty({ type: [PermissionItemDto] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(40)
  permissions!: PermissionItemDto[];
}

export class ApprovalRequestDto {
  @ApiProperty() @IsString() @MaxLength(80) action!: string;
  @ApiProperty() @IsObject() payload!: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class ApprovalDecisionDto {
  @ApiProperty() @IsBoolean() approve!: boolean;
}

export class RefreshCredentialDto {
  @ApiProperty() @IsString() refreshToken!: string;
}

export class CreateTaskDto {
  @ApiProperty() @IsString() @MaxLength(60) taskType!: string;
  @ApiProperty() @IsObject() payload!: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsString() scheduledAt?: string;
}
