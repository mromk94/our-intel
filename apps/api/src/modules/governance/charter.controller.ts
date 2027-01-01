import { Body, Controller, Get, Param, ParseIntPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import type { User } from '@prisma/client';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { CharterService } from './charter.service';
import { GovernanceFlagGuard } from './governance-flag.guard';

class ProposeAmendmentDto {
  @IsOptional() @IsString() versionId?: string;
  @IsString() @MaxLength(200) title!: string;
  @IsString() @MaxLength(2000) summary!: string;
  @IsOptional() @IsString() proposedBody?: string;
}

@ApiTags('governance')
@UseGuards(GovernanceFlagGuard)
@Controller({ path: 'governance/charter', version: '1' })
export class CharterController {
  constructor(private readonly charter: CharterService) {}

  @Get()
  @Public()
  @ApiOperation({ summary: 'The governing charter — current published version' })
  current() {
    return this.charter.current();
  }

  @Get('versions')
  @Public()
  @ApiOperation({ summary: 'Version history — current and previous charters' })
  versions() {
    return this.charter.listVersions();
  }

  @Get('versions/:version')
  @Public()
  @ApiOperation({ summary: 'A specific charter version by number' })
  version(@Param('version', ParseIntPipe) version: number) {
    return this.charter.getVersion(version);
  }

  @Get('policies')
  @Public()
  @ApiOperation({ summary: 'Active governance policy registry — machine-enforceable provisions' })
  policies() {
    return this.charter.listPolicies();
  }

  @Post('amendments')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Propose a charter amendment (any member; platform admin decides)' })
  propose(@CurrentUser() user: User, @Body() dto: ProposeAmendmentDto) {
    return this.charter.proposeAmendment(user.id, dto);
  }

  @Get('amendments/mine')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'My amendment proposals' })
  mine(@CurrentUser() user: User) {
    return this.charter.myAmendments(user.id);
  }

  @Post('amendments/:id/withdraw')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Withdraw your own proposal' })
  withdraw(@CurrentUser() user: User, @Param('id') id: string) {
    return this.charter.withdrawAmendment(user.id, id);
  }
}
