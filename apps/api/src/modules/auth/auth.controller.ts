import { Body, Controller, Delete, Get, Headers, Ip, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  IsEmail, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength,
} from 'class-validator';
import type { User } from '@prisma/client';
import { Public } from '../../common/auth/public.decorator';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthService } from './auth.service';

class DevSessionDto {
  @IsString() handle!: string;
}

class RegisterDto {
  @IsEmail() email!: string;
  @Matches(/^[a-z0-9_.]{3,20}$/, { message: 'Handle must be 3-20 chars: a-z 0-9 _ .' })
  handle!: string;
  @MinLength(8) @MaxLength(128) password!: string;
  @IsOptional() @IsString() @MaxLength(20) phone?: string;
  @IsOptional() @IsString() @MaxLength(80) displayName?: string;
  @IsOptional() @IsString() deviceId?: string;
  @IsOptional() @IsString() @MaxLength(60) deviceLabel?: string;
}

class LoginDto {
  @IsString() identity!: string; // email or handle
  @IsString() password!: string;
  @IsOptional() @IsString() deviceId?: string;
  @IsOptional() @IsString() @MaxLength(60) deviceLabel?: string;
}

class RefreshDto {
  @IsString() token!: string;
}

class TokenDto {
  @IsString() token!: string;
}

class RecoverDto {
  @IsEmail() email!: string;
}

class ResetDto {
  @IsString() token!: string;
  @MinLength(8) @MaxLength(128) password!: string;
}

class PhoneSendDto {
  @IsString() @MaxLength(20) phone!: string;
}

class PhoneVerifyDto {
  @IsString() @MaxLength(10) code!: string;
}

class DeviceDto {
  @IsIn(['ios', 'android', 'web']) kind!: string;
  @IsOptional() @IsString() pushToken?: string;
  @IsOptional() @IsString() @MaxLength(60) label?: string;
}

@ApiTags('auth')
@Controller({ path: 'auth', version: '1' })
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /** Dev-only: mint a session for a seeded user. */
  @Post('dev-session')
  @Public()
  @ApiOperation({ summary: '[dev] Mint a session token for an existing user' })
  devSession(@Body() dto: DevSessionDto) {
    return this.auth.devSession(dto.handle);
  }

  @Post('register')
  @Public()
  @ApiOperation({ summary: 'Create account — returns a session token; verification email sent' })
  register(@Body() dto: RegisterDto, @Ip() ip: string, @Headers('user-agent') ua?: string) {
    return this.auth.register(dto, { ip, userAgent: ua, deviceId: dto.deviceId, deviceLabel: dto.deviceLabel });
  }

  @Post('login')
  @Public()
  @ApiOperation({ summary: 'Login with email/handle + password — returns a session token' })
  login(@Body() dto: LoginDto, @Ip() ip: string, @Headers('user-agent') ua?: string) {
    return this.auth.login(dto, { ip, userAgent: ua, deviceId: dto.deviceId, deviceLabel: dto.deviceLabel });
  }

  @Post('refresh')
  @Public()
  @ApiOperation({ summary: 'Rotate a session token — old token dies, new one issued' })
  refresh(@Body() dto: RefreshDto, @Ip() ip: string, @Headers('user-agent') ua?: string) {
    return this.auth.refresh(dto.token, { ip, userAgent: ua });
  }

  @Post('logout')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke the current session' })
  logout(@Headers('authorization') header?: string) {
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
    return this.auth.logout(AuthService.hashToken(token));
  }

  @Post('logout-all')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke every session except the current one' })
  logoutAll(@CurrentUser() user: User, @Headers('authorization') header?: string) {
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
    return this.auth.revokeAllSessions(user.id, AuthService.hashToken(token));
  }

  // ------------------------------------------------------------ verification

  @Post('verify-email')
  @Public()
  @ApiOperation({ summary: 'Confirm an email-verification token' })
  verifyEmail(@Body() dto: TokenDto) {
    return this.auth.verifyEmailToken(dto.token);
  }

  @Post('verify-email/send')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Resend the email verification link' })
  sendVerify(@CurrentUser() user: User) {
    return this.auth.sendEmailVerification(user.id);
  }

  @Post('phone/send')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Send a phone verification code' })
  phoneSend(@CurrentUser() user: User, @Body() dto: PhoneSendDto) {
    return this.auth.sendPhoneCode(user.id, dto.phone);
  }

  @Post('phone/verify')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Confirm a phone verification code' })
  phoneVerify(@CurrentUser() user: User, @Body() dto: PhoneVerifyDto) {
    return this.auth.verifyPhoneCode(user.id, dto.code);
  }

  // ------------------------------------------------------------ recovery

  @Post('recover')
  @Public()
  @ApiOperation({ summary: 'Request a password reset link (always 200 — no account disclosure)' })
  recover(@Body() dto: RecoverDto, @Ip() ip: string) {
    return this.auth.recover(dto.email, ip);
  }

  @Post('reset')
  @Public()
  @ApiOperation({ summary: 'Set a new password using the reset token — kills all sessions' })
  reset(@Body() dto: ResetDto) {
    return this.auth.resetPassword(dto.token, dto.password);
  }

  // ------------------------------------------------------------ sessions + devices

  @Get('sessions')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List your active sessions' })
  sessions(@CurrentUser() user: User, @Headers('authorization') header?: string) {
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
    return this.auth.listSessions(user.id, AuthService.hashToken(token));
  }

  @Delete('sessions/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke one of your sessions' })
  revokeSession(@CurrentUser() user: User, @Param('id') id: string) {
    return this.auth.revokeSession(user.id, id);
  }

  @Post('devices')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Register/update a device' })
  registerDevice(@CurrentUser() user: User, @Body() dto: DeviceDto) {
    return this.auth.registerDevice(user.id, dto);
  }

  @Get('devices')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List your devices' })
  devices(@CurrentUser() user: User) {
    return this.auth.listDevices(user.id);
  }

  @Delete('devices/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Remove a device' })
  removeDevice(@CurrentUser() user: User, @Param('id') id: string) {
    return this.auth.removeDevice(user.id, id);
  }
}
