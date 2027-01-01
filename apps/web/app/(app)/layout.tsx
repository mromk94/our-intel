import { WebShell } from '../../components/web-shell';
import { Onboarding } from '../../components/plain-ux';
import { QuickActions } from '../../components/quick-actions';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <WebShell>
      {children}
      <Onboarding />
      <QuickActions />
    </WebShell>
  );
}
