export interface FlagProps {
  /** ISO 3166-1 alpha-2 code, e.g. "NG". */
  countryCode: string;
  size?: 'sm' | 'md' | 'lg';
  /** Visible label for assistive tech (e.g. "Nigeria"). */
  label?: string;
}

/** Converts an ISO alpha-2 code to its regional-indicator emoji flag. */
export function isoToFlagEmoji(iso2: string): string {
  const code = iso2.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return '🏳️';
  return String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

/** Country flag indicator. Zero-asset: uses regional indicator symbols. */
export function Flag({ countryCode, size = 'md', label }: FlagProps) {
  return (
    <span
      className={`oi-flag oi-flag--${size}`}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {isoToFlagEmoji(countryCode)}
    </span>
  );
}
