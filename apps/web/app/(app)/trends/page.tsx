import { ScreenStub } from '../../../components/screen-stub';

/** Trends — Intel Pulse surface (Prompt 11 wires live trends). */
export default function TrendsPage() {
  const items = [
    ['Lagos election', 'Elections · Nigeria', '1,284'],
    ['Metro disruption', 'Infrastructure · Brazil', '412'],
    ['Cyclone watch', 'Weather · Bay of Bengal', '386'],
  ] as const;

  return (
    <ScreenStub title="Trends" purpose="What the world is reporting right now.">
      <div className="oi-stack" style={{ gap: 0 }}>
        {items.map(([title, meta, count], i) => (
          <div
            key={title}
            className="oi-row"
            style={{
              justifyContent: 'space-between',
              padding: 'var(--oi-space-4) 0',
              borderBottom: '1px solid var(--oi-border-subtle)',
            }}
          >
            <span className="oi-stat-value" style={{ fontSize: 20, width: 32 }}>
              {i + 1}
            </span>
            <div className="oi-stack" style={{ flex: 1, gap: 2 }}>
              <span className="oi-card-title">{title}</span>
              <span className="oi-caption">{meta}</span>
            </div>
            <span className="oi-stat-value" style={{ fontSize: 18 }}>{count}</span>
          </div>
        ))}
      </div>
    </ScreenStub>
  );
}
