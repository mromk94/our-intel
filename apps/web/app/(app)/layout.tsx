import { WebShell } from '../../components/web-shell';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <WebShell>{children}</WebShell>;
}
