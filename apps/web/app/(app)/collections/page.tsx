import { ScreenStub } from '../../../components/screen-stub';

/** Collections — saved reports and curated sets. */
export default function CollectionsPage() {
  const items = [
    ['🔖', 'Saved reports', '3 items'],
    ['🗂', 'Lagos election watch', '12 items'],
  ] as const;

  return (
    <ScreenStub title="Collections" purpose="Your saved and curated report sets.">
      <div className="oi-stack">
        {items.map(([icon, name, count]) => (
          <div
            key={name}
            className="oi-row"
            style={{
              justifyContent: 'space-between',
              padding: 'var(--oi-space-4) 0',
              borderBottom: '1px solid var(--oi-border-subtle)',
            }}
          >
            <span aria-hidden="true">{icon}</span>
            <div className="oi-stack" style={{ flex: 1, gap: 2 }}>
              <span className="oi-card-title">{name}</span>
              <span className="oi-caption">{count}</span>
            </div>
            <span aria-hidden="true" style={{ color: 'var(--oi-text-tertiary)' }}>→</span>
          </div>
        ))}
      </div>
    </ScreenStub>
  );
}
