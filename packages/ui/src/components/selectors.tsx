'use client';

import { Select } from './Select';
import type { SelectOption } from './Select';
import type { CategoryKey } from '@our-intel/design-tokens';

export interface LocationSelectorProps {
  countries: SelectOption[];
  /** Available once a country is picked — the flexible admin hierarchy. */
  adminAreas?: SelectOption[];
  localities?: SelectOption[];
  value: { country?: string; adminArea?: string; locality?: string };
  onChange: (value: { country?: string; adminArea?: string; locality?: string }) => void;
  disabled?: boolean;
}

/**
 * Progressive location selector: Country → admin level → locality.
 * Options are supplied by the caller (geography API in Prompt 05) — the
 * component itself carries no country-specific hardcoding.
 */
export function LocationSelector({ countries, adminAreas = [], localities = [], value, onChange, disabled }: LocationSelectorProps) {
  return (
    <div className="oi-grid" style={{ gap: 12 }}>
      <Select
        label="Country"
        placeholder="Select country"
        options={countries}
        value={value.country ?? ''}
        disabled={disabled}
        onChange={(e) => onChange({ country: e.target.value })}
      />
      {value.country && adminAreas.length > 0 && (
        <Select
          label="State / Region"
          placeholder="Select area"
          options={adminAreas}
          value={value.adminArea ?? ''}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, adminArea: e.target.value, locality: undefined })}
        />
      )}
      {value.adminArea && localities.length > 0 && (
        <Select
          label="City / Locality"
          placeholder="Select locality"
          options={localities}
          value={value.locality ?? ''}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, locality: e.target.value })}
        />
      )}
    </div>
  );
}

export interface CategoryGroup {
  key: CategoryKey;
  label: string;
  subcategories?: SelectOption[];
}

export interface CategorySelectorProps {
  categories: CategoryGroup[];
  value: { category?: string; subcategory?: string };
  onChange: (value: { category?: string; subcategory?: string }) => void;
  disabled?: boolean;
}

/** Hierarchical category picker — category unlocks its subcategory list. */
export function CategorySelector({ categories, value, onChange, disabled }: CategorySelectorProps) {
  const selected = categories.find((c) => c.key === value.category);
  return (
    <div className="oi-grid" style={{ gap: 12 }}>
      <Select
        label="Category"
        placeholder="Select category"
        options={categories.map((c) => ({ value: c.key, label: c.label }))}
        value={value.category ?? ''}
        disabled={disabled}
        onChange={(e) => onChange({ category: e.target.value })}
      />
      {selected?.subcategories && selected.subcategories.length > 0 && (
        <Select
          label="Subcategory"
          placeholder="Select subcategory"
          options={selected.subcategories}
          value={value.subcategory ?? ''}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, subcategory: e.target.value })}
        />
      )}
    </div>
  );
}
