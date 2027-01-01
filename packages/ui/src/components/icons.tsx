import type { CSSProperties, ReactNode } from 'react';

/**
 * OUR INTEL — inline SVG icon set.
 *
 * Replaces emoji glyphs in chrome/navigation/actions with a consistent
 * stroke system: 24×24 grid, 1.6px stroke, round caps/joins,
 * currentColor. Mature, quiet, glass-friendly. Icons are decorative —
 * callers must provide an accessible label on the wrapping control.
 */
function Svg({ size, sw, style, children }: { size: number; sw: number; style?: CSSProperties; children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={sw}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      style={{ display: 'block', flex: 'none', ...style }}
    >
      {children}
    </svg>
  );
}

export interface IconProps {
  size?: number;
  strokeWidth?: number;
  style?: CSSProperties;
}

const make = (paths: ReactNode) =>
  function Icon({ size = 20, strokeWidth = 1.6, style }: IconProps) {
    return (
      <Svg size={size} sw={strokeWidth} style={style}>
        {paths}
      </Svg>
    );
  };

/** Inline style for an icon flowing inside body text. */
export const inlineIcon: CSSProperties = { display: 'inline-block', verticalAlign: '-0.15em' };

/* ── Navigation ─────────────────────────────────────────────────────── */

export const IFeed = make(
  <>
    <rect x="3.5" y="4" width="17" height="16" rx="2.5" />
    <path d="M7.5 9h6" />
    <path d="M7.5 12.75h9" />
    <path d="M7.5 16.5h4.5" />
    <path d="M17 8.25v8" opacity="0.55" />
  </>,
);

export const IMap = make(
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M15.6 8.4l-2.2 5-5 2.2 2.2-5z" />
  </>,
);

export const IClips = make(
  <>
    <rect x="3.5" y="4.5" width="17" height="15" rx="4" />
    <path d="M10.3 9.4v5.2l4.4-2.6z" fill="currentColor" stroke="none" />
  </>,
);

export const IProfile = make(
  <>
    <circle cx="12" cy="8" r="3.4" />
    <path d="M5.4 19.6c.9-3.3 3.6-5.1 6.6-5.1s5.7 1.8 6.6 5.1" />
  </>,
);

export const ISearch = make(
  <>
    <circle cx="11" cy="11" r="6.5" />
    <path d="M20 20l-4.35-4.35" />
  </>,
);

export const IBell = make(
  <>
    <path d="M18 15.6H6c1-.9 1.6-1.8 1.6-3.7V10a4.4 4.4 0 0 1 8.8 0v1.9c0 1.9.6 2.8 1.6 3.7z" />
    <path d="M10.1 18.6a2 2 0 0 0 3.8 0" />
  </>,
);

export const ITrends = make(
  <>
    <path d="M4 17.5l4.6-5.2 3.6 3.1 5.8-6.6" />
    <path d="M14.6 8.4H18v3.4" />
  </>,
);

export const IMissions = make(
  <>
    <circle cx="12" cy="12" r="8.5" />
    <circle cx="12" cy="12" r="4.6" />
    <circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none" />
  </>,
);

/** Around You — radar sweep rings + center dot (echoes the brand mark). */
export const IAround = make(
  <>
    <circle cx="12" cy="12" r="2.1" fill="currentColor" stroke="none" />
    <path d="M12 3.5a8.5 8.5 0 0 1 8.5 8.5" />
    <path d="M12 7.7a4.3 4.3 0 0 1 4.3 4.3" opacity="0.6" />
    <path d="M12 20.5a8.5 8.5 0 0 1-8.5-8.5" opacity="0.35" />
    <path d="M12 16.3a4.3 4.3 0 0 1-4.3-4.3" opacity="0.55" />
  </>,
);

/** Locate me — crosshair with tick marks (explicit geolocation action). */
export const ILocate = make(
  <>
    <circle cx="12" cy="12" r="6.5" />
    <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
    <path d="M12 2.6v3M12 18.4v3M2.6 12h3M18.4 12h3" />
  </>,
);

export const IDigest = make(
  <>
    <path d="M4 6.5h13.5A2.5 2.5 0 0 1 20 9v8.5H6.5A2.5 2.5 0 0 1 4 15z" />
    <path d="M20 12h-2.5" />
    <path d="M7.5 10h6M7.5 13h6" />
  </>,
);

export const ILive = make(
  <>
    <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
    <path d="M8.2 15.8a5.3 5.3 0 0 1 0-7.6M15.8 8.2a5.3 5.3 0 0 1 0 7.6" />
    <path d="M5.6 18.4a9 9 0 0 1 0-12.8M18.4 5.6a9 9 0 0 1 0 12.8" />
  </>,
);

export const ISpark = make(
  <>
    <path d="M12 3.8l1.9 5.3 5.3 1.9-5.3 1.9L12 18.2l-1.9-5.3-5.3-1.9 5.3-1.9z" />
  </>,
);

export const IPro = make(
  <>
    <path d="M12 3.5l7.5 5.5L12 20.5 4.5 9z" />
    <path d="M4.5 9h15" />
    <path d="M9.2 9L12 20.5 14.8 9" opacity="0.55" />
  </>,
);

export const IMessages = make(
  <path d="M21 11.6a7.6 7.6 0 0 1-7.6 7.6c-1.2 0-2.4-.28-3.45-.78L4 19.9l1.35-4.3A7.6 7.6 0 1 1 21 11.6z" />,
);

export const ICollection = make(
  <>
    <path d="M12 3.6l8.5 4.4-8.5 4.4L3.5 8z" />
    <path d="M5 11.9l7 3.6 7-3.6" />
    <path d="M5 15.6l7 3.6 7-3.6" opacity="0.55" />
  </>,
);

export const ISettings = make(
  <>
    <path d="M4 7.6h8.6M18.2 7.6H20M4 16.4h3.8M13.4 16.4H20" />
    <circle cx="15.4" cy="7.6" r="2.3" />
    <circle cx="10.6" cy="16.4" r="2.3" />
  </>,
);

export const IDesign = make(
  <path d="M12 3.4s6.4 6.9 6.4 11.1a6.4 6.4 0 1 1-12.8 0C5.6 10.3 12 3.4 12 3.4z" />,
);

export const IPlus = make(<path d="M12 5.5v13M5.5 12h13" />);

export const IBolt = make(
  <path d="M13.2 3.5L6 13.4h4.7l-1.5 7.1L16.8 11h-4.7z" />,
);

export const IGlobe = make(
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M3.5 12h17" />
    <path d="M12 3.5c2.4 2.3 3.7 5.2 3.7 8.5s-1.3 6.2-3.7 8.5c-2.4-2.3-3.7-5.2-3.7-8.5s1.3-6.2 3.7-8.5z" />
  </>,
);

export const IPin = make(
  <>
    <path d="M12 21s6.4-5.4 6.4-11a6.4 6.4 0 1 0-12.8 0c0 5.6 6.4 11 6.4 11z" />
    <circle cx="12" cy="10" r="2.3" />
  </>,
);

export const IBookmark = make(
  <path d="M7.2 4.8A1.6 1.6 0 0 1 8.8 3.2h6.4a1.6 1.6 0 0 1 1.6 1.6V21L12 17.7 7.2 21z" />,
);

export const IPeople = make(
  <>
    <circle cx="9" cy="8.4" r="3" />
    <path d="M3.6 19.4c.75-2.9 3-4.6 5.4-4.6s4.65 1.7 5.4 4.6" />
    <path d="M15.4 5.8a3 3 0 0 1 0 5.6M17.6 15.2c1.6.7 2.6 2.1 3 4.2" />
  </>,
);

/* ── Actions + status ───────────────────────────────────────────────── */

export const IUpvote = make(<path d="M5.5 15.5l6.5-7 6.5 7" />);

export const ICheck = make(<path d="M5 12.8l4.4 4.4L19 7.6" />);

export const ICheckCircle = make(
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M8.2 12.4l2.6 2.6 5-5.4" />
  </>,
);

export const IArrowUp = make(<path d="M12 19.5V4.5M6 10.5l6-6 6 6" />);

export const IRepost = make(
  <>
    <path d="M4 8.5A4.5 4.5 0 0 1 8.5 4h8" />
    <path d="M13.5 1.5L17 4l-3.5 2.5" />
    <path d="M20 15.5A4.5 4.5 0 0 1 15.5 20h-8" />
    <path d="M10.5 22.5L7 20l3.5-2.5" />
  </>,
);

export const IRefresh = make(
  <>
    <path d="M20 12a8 8 0 1 1-2.35-5.65" />
    <path d="M20 3.5v4.2h-4.2" />
  </>,
);

export const IMore = make(
  <>
    <circle cx="5.5" cy="12" r="1.3" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
    <circle cx="18.5" cy="12" r="1.3" fill="currentColor" stroke="none" />
  </>,
);

export const IAlert = make(
  <>
    <path d="M10.7 4.6L3.4 17.4a2 2 0 0 0 1.75 3.1h13.7a2 2 0 0 0 1.75-3.1L13.3 4.6a1.55 1.55 0 0 0-2.6 0z" />
    <path d="M12 9.4v4.4" />
    <path d="M12 17.1h.01" />
  </>,
);

export const ISort = make(
  <>
    <path d="M7.5 5v14M7.5 19l-2.8-2.8M7.5 19l2.8-2.8" />
    <path d="M16.5 19V5M16.5 5l-2.8 2.8M16.5 5l2.8 2.8" />
  </>,
);

export const IInbox = make(
  <>
    <path d="M4 13.5l2.8-8.5h10.4L20 13.5V18a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 18z" />
    <path d="M4 13.5h4.8a3.2 3.2 0 0 0 6.4 0H20" />
  </>,
);

export const IShare = make(
  <>
    <path d="M12 3v11.5M8.3 6.3L12 2.8l3.7 3.5" />
    <path d="M6 10.5H5.5A1.5 1.5 0 0 0 4 12v7.5A1.5 1.5 0 0 0 5.5 21h13a1.5 1.5 0 0 0 1.5-1.5V12a1.5 1.5 0 0 0-1.5-1.5H18" />
  </>,
);

export const IFlag = make(
  <>
    <path d="M6 21V4.5" />
    <path d="M6 5.5c4-2.2 7 2 12 0v8.5c-5 2-8-2.2-12 0" />
  </>,
);

export const IHeart = make(
  <path d="M12 20s-7.4-4.5-9.2-9.5A5.1 5.1 0 0 1 12 6a5.1 5.1 0 0 1 9.2 4.5C19.4 15.5 12 20 12 20z" />,
);

export const IBulb = make(
  <>
    <path d="M12 3.5a6 6 0 0 1 3.5 10.85c-.8.6-1.15 1.15-1.25 1.65h-4.5c-.1-.5-.45-1.05-1.25-1.65A6 6 0 0 1 12 3.5z" />
    <path d="M9.7 18.4h4.6M10.5 21h3" />
  </>,
);

export const IExclaimCircle = make(
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5v6" />
    <path d="M12 17h.01" />
  </>,
);

export const IX = make(<path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />);

export const IEvidence = make(
  <>
    <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
    <circle cx="9" cy="10" r="1.8" />
    <path d="M4.5 16.5l4.5-4.5 3.5 3.5 3-3 4 4" />
  </>,
);

export const IClock = make(
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7v5.5l3.5 2" />
  </>,
);

export const ICamera = make(
  <>
    <rect x="3.5" y="7" width="17" height="13" rx="2.5" />
    <path d="M9 7l1.2-2.5h3.6L15 7" />
    <circle cx="12" cy="13" r="3.4" />
  </>,
);

export const IChevronDown = make(<path d="M6 9.5l6 6 6-6" />);

export const IChevronLeft = make(<path d="M14.5 6l-6 6 6 6" />);

export const IChevronRight = make(<path d="M9.5 6l6 6-6 6" />);

export const IPlay = make(<path d="M8 5.5v13l10-6.5z" />);

export const IPause = make(<path d="M9 5.5v13M15 5.5v13" />);

export const IVolume = make(
  <>
    <path d="M4 9.5v5h3.5L13 19V5L7.5 9.5z" />
    <path d="M16 9.2a4.4 4.4 0 0 1 0 5.6" />
    <path d="M18.4 6.8a8 8 0 0 1 0 10.4" />
  </>,
);

export const IVolumeOff = make(
  <>
    <path d="M4 9.5v5h3.5L13 19V5L7.5 9.5z" />
    <path d="M16.5 9.5l5 5M21.5 9.5l-5 5" />
  </>,
);

export const IMic = make(
  <>
    <rect x="9" y="3.5" width="6" height="11" rx="3" />
    <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" />
    <path d="M12 18v3" />
  </>,
);

/** Status glyphs used by badges — half/empty/filled circles. */
export const ICircleOpen = make(<circle cx="12" cy="12" r="6.5" strokeDasharray="3 3.4" />);

export const ICircleHalf = make(
  <>
    <circle cx="12" cy="12" r="6.5" />
    <path d="M12 5.5a6.5 6.5 0 0 1 0 13z" fill="currentColor" stroke="none" />
  </>,
);
