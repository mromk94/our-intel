import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { ApiErrorBody } from '@our-intel/api-contracts';
import type { Request, Response } from 'express';

interface HttpExceptionBody {
  message?: string | string[];
  error?: string;
  statusCode?: number;
  [key: string]: unknown;
}

/**
 * Centralized error handling: every thrown error leaves the API in the same
 * ApiErrorBody shape, with a request id, and 5xx errors are logged. Errors
 * are never suppressed silently and never leak stack traces to clients.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request & { id?: string }>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    let message = 'An unexpected error occurred.';
    let details: unknown;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      code = this.errorCodeFor(status, exception);
      const body = exception.getResponse();
      if (typeof body === 'string') {
        message = body;
      } else if (body && typeof body === 'object') {
        const parsed = body as HttpExceptionBody;
        message = Array.isArray(parsed.message)
          ? 'Validation failed.'
          : (parsed.message ?? exception.message);
        details = Array.isArray(parsed.message) ? parsed.message : undefined;
        // OAuth 2.x error bodies carry { error, error_description } — surface
        // the RFC code verbatim so token/authorization clients can branch on
        // it (e.g. authorization_pending vs slow_down polling semantics).
        if (typeof parsed.error === 'string' && typeof parsed.error_description === 'string') {
          code = parsed.error;
          message = parsed.error_description;
          details = { error: parsed.error, error_description: parsed.error_description };
        }
        // Machine-consumable codes — an author who sets an explicit
        // SCREAMING_SNAKE code on an exception body intends it to surface
        // (e.g. CONNECT's SCOPE_DENIED / APPROVAL_MISMATCH). Gated to the
        // code shape so arbitrary bodies can't inject stray values.
        else if (typeof parsed.code === 'string' && /^[A-Z][A-Z0-9_]{2,40}$/.test(parsed.code)) {
          code = parsed.code;
        }
      } else {
        message = exception.message;
      }
    } else {
      this.logger.error(
        `Unhandled exception on ${request.method} ${request.url}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    const body: ApiErrorBody = {
      error: {
        code,
        message,
        details,
        requestId: request.id,
      },
    };
    response.status(status).json(body);
  }

  private errorCodeFor(status: number, exception: HttpException): string {
    if (status === HttpStatus.BAD_REQUEST) return 'VALIDATION_ERROR';
    if (status === HttpStatus.UNAUTHORIZED) return 'UNAUTHORIZED';
    if (status === HttpStatus.FORBIDDEN) return 'FORBIDDEN';
    if (status === HttpStatus.NOT_FOUND) return 'NOT_FOUND';
    if (status === HttpStatus.CONFLICT) return 'CONFLICT';
    if (status === HttpStatus.TOO_MANY_REQUESTS) return 'RATE_LIMITED';
    return exception.name.replace(/Exception$/, '').toUpperCase() || 'HTTP_ERROR';
  }
}
