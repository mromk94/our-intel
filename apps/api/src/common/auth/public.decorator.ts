import { SetMetadata } from '@nestjs/common';

/** Marks a route as unauthenticated — skips the global AuthGuard. */
export const IS_PUBLIC_ROUTE = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_ROUTE, true);
