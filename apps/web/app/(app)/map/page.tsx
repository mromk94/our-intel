'use client';

import { FilterChip } from '@our-intel/ui';
import { ScreenStub } from '../../../components/screen-stub';

/** Intel map — geo-located reports (MapLibre wiring in Prompt 09). */
export default function MapPage() {
  return (
    <ScreenStub
      title="Map"
      purpose="Every geo-located report as a marker. Filter chips refine; markers open report detail."
    >
      <div className="oi-row">
        <FilterChip active>All</FilterChip>
        <FilterChip count={24}>Elections</FilterChip>
        <FilterChip>Security</FilterChip>
        <FilterChip>Weather</FilterChip>
        <FilterChip>Verified only</FilterChip>
      </div>
      <div
        className="oi-surface"
        style={{
          borderRadius: 'var(--oi-radius-md)',
          minHeight: 320,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--oi-text-tertiary)',
        }}
      >
        MapLibre surface — Prompt 09
      </div>
    </ScreenStub>
  );
}
