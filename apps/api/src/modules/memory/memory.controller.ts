import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsEnum, IsObject, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { PersonalMemoryKind, type User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { CursorQueryDto } from '../../common/pagination/cursor';
import { MemoryService } from './memory.service';

class CreateMemoryDto {
  @IsEnum(PersonalMemoryKind) kind!: PersonalMemoryKind;
  @IsString() @MaxLength(500) text!: string;
  @IsOptional() @IsObject() data?: Record<string, unknown>;
  @IsOptional() @IsString() @MaxLength(500) sourceInstruction?: string;
}

class UpdateMemoryDto {
  @IsOptional() @IsEnum(PersonalMemoryKind) kind?: PersonalMemoryKind;
  @IsOptional() @IsString() @MaxLength(500) text?: string;
  @IsOptional() @IsObject() data?: Record<string, unknown>;
}

@ApiTags('memory')
@ApiBearerAuth()
@Controller({ path: 'memory', version: '1' })
export class MemoryController {
  constructor(private readonly memory: MemoryService) {}

  @Get()
  @ApiOperation({ summary: 'My personal intel memory — unfiltered owner view' })
  list(@CurrentUser() user: User, @Query('kind') kind?: PersonalMemoryKind) {
    return this.memory.list(user.id, kind);
  }

  @Get('access')
  @ApiOperation({ summary: 'Access log — which agents read/wrote which memories, when' })
  access(@CurrentUser() user: User, @Query() q: CursorQueryDto) {
    return this.memory.accessLog(user.id, q);
  }

  @Post()
  @ApiOperation({ summary: 'Remember something — text + optional structured data' })
  create(@CurrentUser() user: User, @Body() dto: CreateMemoryDto) {
    return this.memory.remember(user.id, dto, undefined);
  }

  @Patch(':id')
  update(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateMemoryDto) {
    return this.memory.update(user.id, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: User, @Param('id') id: string) {
    return this.memory.remove(user.id, id);
  }
}
