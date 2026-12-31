import { Body, Controller, Headers, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsString } from 'class-validator';
import { Public } from '../../common/auth/public.decorator';
import { AuthService } from './auth.service';

class DevSessionDto {
  @IsString() handle!: string;
}

@ApiTags('auth')
@Controller({ path: 'auth', version: '1' })
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /** Dev-only: mint a session for a seeded user. Prompt 06 replaces with real login. */
  @Post('dev-session')
  @Public()
  @ApiOperation({ summary: '[dev] Mint a session token for an existing user' })
  devSession(@Body() dto: DevSessionDto) {
    return this.auth.devSession(dto.handle);
  }

  @Post('logout')
  @ApiOperation({ summary: 'Revoke the current session' })
  logout(@Headers('authorization') header?: string) {
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
    return this.auth.logout(AuthService.hashToken(token));
  }
}
