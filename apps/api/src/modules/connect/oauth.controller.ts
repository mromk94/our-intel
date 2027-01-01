import { Body, Controller, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/auth/public.decorator';
import { ConnectOAuthService } from './oauth.service';
import { DeviceCodeDto, OAuthRevokeDto, OAuthTokenDto } from './connect.dto';

/**
 * The OAuth endpoints — agent-facing, unauthenticated by sessions.
 * Credentials are validated by grant type: client_secret for
 * confidential clients, PKCE + single-use code for the browser flow,
 * the device code itself for the device grant.
 */
@ApiTags('connect-oauth')
@Public()
@Controller({ path: 'oauth', version: '1' })
export class ConnectOAuthController {
  constructor(private readonly oauth: ConnectOAuthService) {}

  @Post('token')
  @ApiOperation({ summary: 'Token endpoint — authorization_code, refresh_token, device_code' })
  token(@Body() dto: OAuthTokenDto) {
    return this.oauth.token({
      grantType: dto.grant_type,
      code: dto.code,
      redirectUri: dto.redirect_uri,
      clientId: dto.client_id,
      clientSecret: dto.client_secret,
      codeVerifier: dto.code_verifier,
      refreshToken: dto.refresh_token,
      deviceCode: dto.device_code,
    });
  }

  @Post('revoke')
  @ApiOperation({ summary: 'Revoke a credential — idempotent' })
  revoke(@Body() dto: OAuthRevokeDto) {
    return this.oauth.revoke({ token: dto.token, clientId: dto.client_id });
  }

  @Post('introspect')
  introspect(@Body() dto: OAuthRevokeDto) {
    return this.oauth.introspect({ token: dto.token });
  }

  @Post('device/code')
  @ApiOperation({ summary: 'RFC 8628 — issue a device_code + user_code' })
  deviceCode(@Body() dto: DeviceCodeDto) {
    return this.oauth.deviceCodeCreate({
      clientId: dto.client_id,
      clientSecret: dto.client_secret,
      scopes: dto.scopes,
    });
  }
}
