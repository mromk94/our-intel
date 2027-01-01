import { WebShell } from '../../components/web-shell';
import { Onboarding } from '../../components/plain-ux';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <WebShell>
      {children}
      <Onboarding />
    </WebShell>
  );
}
