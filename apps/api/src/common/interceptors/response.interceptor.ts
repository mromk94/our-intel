import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ApiEnvelope } from '@our-intel/api-contracts';
import { map, Observable } from 'rxjs';
import { SKIP_ENVELOPE_KEY } from './skip-envelope.decorator';

/**
 * Standard response envelope: every successful response is wrapped in
 * { data, meta } so clients get a consistent shape and a request id for
 * support/debugging. Routes can opt out with @SkipEnvelope() (health checks,
 * binary/streaming responses).
 */
@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<ApiEnvelope<unknown>> {
    const skip = this.reflector.getAllAndOverride<boolean>(SKIP_ENVELOPE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skip) {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest<{ id?: string }>();
    return next.handle().pipe(
      map((payload) => ({
        data: payload,
        meta: { requestId: request.id },
      })),
    );
  }
}
