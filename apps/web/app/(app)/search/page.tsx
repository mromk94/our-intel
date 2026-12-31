'use client';

import { LocationPill, SearchField } from '@our-intel/ui';
import { ScreenStub } from '../../../components/screen-stub';

/** Search — reports, people, places (Prompt 11 wires the index). */
export default function SearchPage() {
  return (
    <ScreenStub title="Search" purpose="Find reports, correspondents and places.">
      <SearchField placeholder="Reports, places, people…" autoFocus />
      <p className="oi-overline" style={{ margin: 'var(--oi-space-6) 0 var(--oi-space-3)' }}>
        Trending places
      </p>
      <div className="oi-row">
        <LocationPill countryCode="NG" label="Nigeria · Lagos" />
        <LocationPill countryCode="BR" label="Brazil · São Paulo" />
        <LocationPill countryCode="IN" label="India · Mumbai" />
      </div>
    </ScreenStub>
  );
}
