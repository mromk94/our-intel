import { ScreenStub } from '../../../components/screen-stub';
import { TourRestartLink } from '../../../components/plain-ux';
import { DataSaverRow, PerfModeCard, PerfStatsCard } from '../../../components/data-saver';

/** Settings hub — account, privacy, notifications, blocked accounts. */
export default function SettingsPage() {
  const items = [
    ['Account', 'Email, phone, password, data export'],
    ['Privacy', 'Anonymity defaults, location precision, profile visibility'],
    ['Notifications', 'Report updates, followed areas, messages'],
    ['Blocked accounts', 'Manage blocked users'],
    ['Help', 'Replay the quick tour of the app'],
  ] as const;

  return (
    <ScreenStub title="Settings" purpose="Account, privacy and notification controls.">
      <div className="oi-stack">
        <DataSaverRow />
        <PerfModeCard />
        <PerfStatsCard />
        {items.map(([name, meta]) => (
          <div
            key={name}
            className="oi-row"
            style={{
              justifyContent: 'space-between',
              padding: 'var(--oi-space-4) 0',
              borderBottom: '1px solid var(--oi-border-subtle)',
            }}
          >
            <div className="oi-stack" style={{ flex: 1, gap: 2 }}>
              <span className="oi-card-title">{name}</span>
              <span className="oi-caption">{meta}</span>
              {name === 'Help' && <TourRestartLink />}
            </div>
            <span aria-hidden="true" style={{ color: 'var(--oi-text-tertiary)' }}>→</span>
          </div>
        ))}
      </div>
    </ScreenStub>
  );
}
