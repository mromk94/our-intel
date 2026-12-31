import { ScreenStub } from '../../../components/screen-stub';

/** Notifications — report updates, confirmations, follows, system. */
export default function NotificationsPage() {
  const items = [
    ['✓', '48 confirmations on your report in Lagos', '12m'],
    ['📄', 'Update: INEC released a statement', '1h'],
    ['👤', '@chidi started following you', '3h'],
  ] as const;

  return (
    <ScreenStub title="Notifications" purpose="Updates on your reports, areas and network.">
      <div className="oi-stack">
        {items.map(([icon, text, time]) => (
          <div
            key={text}
            className="oi-row"
            style={{
              justifyContent: 'space-between',
              padding: 'var(--oi-space-3) 0',
              borderBottom: '1px solid var(--oi-border-subtle)',
            }}
          >
            <span aria-hidden="true">{icon}</span>
            <span className="oi-body-sm" style={{ flex: 1 }}>{text}</span>
            <span className="oi-caption">{time}</span>
          </div>
        ))}
      </div>
    </ScreenStub>
  );
}
