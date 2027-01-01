import { CanActivate, ExecutionContext, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Master-switch guard — when GOVERNANCE_ENABLED is off the governance
 * surface does not exist at all: every route under it answers 404
 * (not 403 — the feature is absent, not merely forbidden).
 */
@Injectable()
export class GovernanceFlagGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(_context: ExecutionContext): boolean {
    if (this.config.get<boolean>('governance.enabled') === false) {
      throw new NotFoundException('Not found');
    }
    return true;
  }
}
