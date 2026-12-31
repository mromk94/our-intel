import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from './common/auth/public.decorator';

@ApiTags('root')
@Public()
@Controller({ version: '1' })
export class AppController {
  constructor(private readonly config: ConfigService) {}

  @Get()
  @ApiOperation({ summary: 'API service information' })
  root() {
    return {
      service: 'our-intel-api',
      version: '0.1.0',
      environment: this.config.get<string>('env'),
      docs: `/${this.config.get<string>('api.globalPrefix') ?? 'api'}/docs`,
    };
  }
}
