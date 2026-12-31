import { EmptyState } from '@our-intel/ui';
import { ScreenStub } from '../../../components/screen-stub';

/** Intel Live — live/breaking coverage (post-MVP surface). */
export default function LivePage() {
  return (
    <ScreenStub title="Intel Live" purpose="Live coverage of major developing events.">
      <EmptyState
        icon="📡"
        title="Nothing live right now"
        body="Live coverage of major developing events appears here. The Live feature ships post-MVP."
      />
    </ScreenStub>
  );
}
