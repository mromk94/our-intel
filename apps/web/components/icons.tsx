import type { CSSProperties, ReactNode } from 'react';

/**
 * OUR INTEL — inline SVG icon set.
 *
 * Replaces emoji glyphs in chrome/navigation with a consistent stroke
 * system: 24×24 grid, 1.6px stroke, round caps/joins, currentColor.
 * Mature, quiet, glass-friendly. Icons are decorative — callers must
 * provide an accessible label on the wrapping control.
 */
function Svg({ size, sw, children }: { size: number; sw: number; children: ReactNode }) {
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
      style={{ display: 'block', flex: 'none' }}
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
      <Svg size={size} sw={strokeWidth}>
        {paths}
      </Svg>
    );
  };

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
