import { WebShell } from '../../components/web-shell';
import { Onboarding } from '../../components/plain-ux';
import { QuickActions } from '../../components/quick-actions';
import { NetStatus } from '../../components/net-status';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <WebShell>
      <NetStatus />
      {children}
      <Onboarding />
      <QuickActions />
    </WebShell>
  );
}
