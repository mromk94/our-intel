import { Brand } from '../../components/logo';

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
      <Brand size={30} />
      <div className="oi-glass oi-glass--floating" style={{ width: '100%', maxWidth: 400, padding: 'var(--oi-space-7)' }}>
        {children}
      </div>
    </main>
  );
}
