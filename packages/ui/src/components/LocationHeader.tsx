import type { CategoryKey } from '@our-intel/design-tokens';
import { Flag } from './Flag';

export interface LocationHeaderProps {
  countryCode: string;
  country: string;
  /** First/second administrative level, e.g. "Lagos" or "Lagos · Eti-Osa". */
  region?: string;
  locality?: string;
  landmark?: string;
  category?: { key: CategoryKey; label: string };
}

/**
 * Signature location header — the visual identity of an Intel report.
 * Compact single line: 🇳🇬 NIGERIA | LAGOS | ETI-OSA · optional landmark ·
 * optional category badge. Separator is a muted pipe.
 */
export function LocationHeader({ countryCode, country, region, locality, landmark, category }: LocationHeaderProps) {
  const parts = [country, region, locality].filter(Boolean) as string[];
  return (
    <span className="oi-loc-header">
      <Flag countryCode={countryCode} size="sm" label={country} />
      {parts.map((part, i) => (
        <span key={`${i}-${part}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          {i > 0 && <span className="oi-loc-header__sep" aria-hidden="true">|</span>}
          <span className="oi-loc-header__part">{part}</span>
        </span>
      ))}
      {landmark && (
        <>
          <span className="oi-loc-header__sep" aria-hidden="true">·</span>
          <span className="oi-loc-header__landmark">{landmark}</span>
        </>
      )}
      {category && (
        <span
          className="oi-badge"
          style={{
            color: `var(--oi-cat-${category.key})`,
            background: 'var(--oi-bg-elevated)',
            border: `1px solid var(--oi-border-default)`,
          }}
        >
          {category.label}
        </span>
      )}
    </span>
  );
}
