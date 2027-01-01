/** Auth layout — centered floating-glass card over the ambient atmosphere. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 'var(--oi-page-gutter)',
        gap: 'var(--oi-space-6)',
      }}
    >
      <div className="oi-ambient" aria-hidden="true">
        <div className="oi-orb oi-orb--a" />
        <div className="oi-orb oi-orb--b" />
        <div className="oi-orb oi-orb--c" />
        <div className="oi-ambient__fade" />
      </div>
      <span
        style={{
          color: 'var(--oi-accent-primary)',
          fontWeight: 800,
          fontSize: 20,
          letterSpacing: '0.08em',
        }}
      >
        OUR INTEL
      </span>
      <div className="oi-glass oi-glass--floating" style={{ width: '100%', maxWidth: 400, padding: 'var(--oi-space-7)' }}>
        {children}
      </div>
    </main>
  );
}
