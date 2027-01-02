import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ConnectAgentStatus, ConnectAgentType, ConnectPermissionLevel } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEnum, IsInt, IsObject,
  IsOptional, IsString, IsUUID, Max, MaxLength, Min,
} from 'class-validator';

/** Query/form clients send scopes as `a&scopes=b`, `scopes=a,b` or `a b` — normalize to an array. */
const toScopeArray = ({ value }: { value: unknown }): string[] =>
  (Array.isArray(value) ? value : [value])
    .flatMap((v) => String(v).split(/[ ,]+/))
    .filter(Boolean);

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
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) preset?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(365) expiresInDays?: number;
}

export class ApplyPresetDto {
  @ApiProperty() @IsString() @MaxLength(40) preset!: string;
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

// ---- Central action engine ---------------------------------------------

export class ExecuteActionDto {
  @ApiProperty({ description: 'Catalog action id, e.g. intel.search_reports' })
  @IsString() @MaxLength(80) action!: string;
  @ApiPropertyOptional({ description: 'Action input — validated strictly per action' })
  @IsOptional() @IsObject() input?: Record<string, unknown>;
  @ApiPropertyOptional({ description: 'Replay-safe key — same key returns the stored execution' })
  @IsOptional() @IsString() @MaxLength(120) idempotencyKey?: string;
  @ApiPropertyOptional({ description: 'Approved ConnectApproval id — required when the action is approval-gated' })
  @IsOptional() @IsString() approvalId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

// ---- OAuth / device -----------------------------------------------------

export class OAuthTokenDto {
  @ApiProperty() @IsString() grant_type!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() code?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() redirect_uri?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() client_id?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() client_secret?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() code_verifier?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() refresh_token?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() device_code?: string;
}

export class OAuthRevokeDto {
  @ApiProperty() @IsString() token!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() client_id?: string;
}

export class DeviceCodeDto {
  @ApiProperty() @IsString() client_id!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() client_secret?: string;
  @ApiProperty({ type: [String] }) @IsArray() @IsString({ each: true }) @ArrayMaxSize(40) scopes!: string[];
}

export class AuthorizeQueryDto {
  @ApiProperty() @IsString() client_id!: string;
  @ApiProperty() @IsString() redirect_uri!: string;
  @ApiProperty({ type: [String] }) @Transform(toScopeArray) @IsArray() @IsString({ each: true }) @ArrayMaxSize(40) scopes!: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() state?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() code_challenge?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() code_challenge_method?: string;
}

export class AuthorizeDecideDto extends AuthorizeQueryDto {
  @ApiProperty() @IsBoolean() approve!: boolean;
}

export class DeviceLookupDto {
  @ApiProperty() @IsString() @MaxLength(20) userCode!: string;
}

export class DeviceDecideDto extends DeviceLookupDto {
  @ApiProperty() @IsBoolean() approve!: boolean;
}

export class RedirectUrisDto {
  @ApiProperty({ type: [String] }) @IsArray() @IsString({ each: true }) @ArrayMaxSize(10) uris!: string[];
}

// --------------------------------------------------------------------
// CONNECT-13 — developer portal
// --------------------------------------------------------------------

export class DeveloperProfileDto {
  @ApiProperty() @IsString() @MaxLength(120) orgName!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) website?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) supportEmail?: string;
}

export class UpdateDeveloperProfileDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) orgName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) website?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) supportEmail?: string;
}

export class CreateApplicationDto {
  @ApiProperty() @IsString() @MaxLength(120) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) website?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) logoUrl?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) category?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) @ArrayMaxSize(40) requestedScopes?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) @ArrayMaxSize(10) redirectUris?: string[];
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(600) rateLimitPerMin?: number;
}

export class UpdateApplicationDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) website?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) logoUrl?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) category?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) @ArrayMaxSize(40) requestedScopes?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) @ArrayMaxSize(10) redirectUris?: string[];
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsInt() @Min(1) @Max(600) rateLimitPerMin?: number | null;
}

export class ApplicationEnvironmentDto {
  @ApiProperty({ enum: ['DEVELOPMENT', 'PRODUCTION'] })
  @IsString() environment!: 'DEVELOPMENT' | 'PRODUCTION';
}

export class ApplicationStatusDto {
  @ApiProperty({ enum: ['ACTIVE', 'SUSPENDED'] }) @IsString() status!: 'ACTIVE' | 'SUSPENDED';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class RegisterClientDto {
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) @ArrayMaxSize(10) redirect_uris?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) client_name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) token_endpoint_auth_method?: string;
}
