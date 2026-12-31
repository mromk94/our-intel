/** Auth layout — centered, unchrome'd; no app navigation. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 'var(--oi-page-gutter)',
      }}
    >
      <div style={{ width: '100%', maxWidth: 400 }}>{children}</div>
    </main>
  );
}
