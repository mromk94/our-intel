/**
 * OUR INTEL — brand mark + wordmark.
 *
 * The mark is a radar/signal glyph — a centre dot with two sweep arcs
 * inside a gradient squircle. It reads as "intelligence gathering"
 * without leaning on a literal globe or eye. Same artwork powers the
 * favicon (app/icon.svg) so the identity stays consistent.
 */
export function BrandMark({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
      style={{ display: 'block', flex: 'none' }}
    >
      <defs>
        <linearGradient id="oi-mark-g" x1="4" y1="2" x2="28" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#6D9BFF" />
          <stop offset="0.55" stopColor="#4F7DF9" />
          <stop offset="1" stopColor="#7C5CFF" />
        </linearGradient>
      </defs>
      <rect x="1.5" y="1.5" width="29" height="29" rx="8.5" fill="url(#oi-mark-g)" />
      <rect
        x="1.5"
        y="1.5"
        width="29"
        height="29"
        rx="8.5"
        fill="none"
        stroke="rgba(255,255,255,0.35)"
        strokeWidth="0.75"
      />
      <circle cx="16" cy="16" r="2.6" fill="#fff" />
      <path
        d="M16 10.4a5.6 5.6 0 0 1 5.6 5.6"
        fill="none"
        stroke="#fff"
        strokeWidth="2"
        strokeLinecap="round"
        opacity="0.72"
      />
      <path
        d="M16 6a10 10 0 0 1 10 10"
        fill="none"
        stroke="#fff"
        strokeWidth="2"
        strokeLinecap="round"
        opacity="0.42"
      />
    </svg>
  );
}

/** Mark + wordmark lockup for headers and the nav rail. */
export function Brand({ size = 24, compact = false }: { size?: number; compact?: boolean }) {
  return (
    <span
      className="oi-brand"
      style={{ display: 'inline-flex', alignItems: 'center', gap: 9, minWidth: 0 }}
    >
      <BrandMark size={size} />
      {!compact && (
        <span
          style={{
            fontSize: 15.5,
            fontWeight: 800,
            letterSpacing: '0.015em',
            whiteSpace: 'nowrap',
            color: 'var(--oi-text-primary)',
          }}
        >
          Our&nbsp;
          <span style={{ color: 'var(--oi-accent-primary)' }}>Intel</span>
        </span>
      )}
    </span>
  );
}
