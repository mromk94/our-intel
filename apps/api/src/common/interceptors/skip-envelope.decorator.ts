import { SetMetadata } from '@nestjs/common';

export const SKIP_ENVELOPE_KEY = 'our-intel:skip-envelope';

/** Opt a route out of the standard { data, meta } response envelope. */
export const SkipEnvelope = () => SetMetadata(SKIP_ENVELOPE_KEY, true);
