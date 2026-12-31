import { EmptyState } from '@our-intel/ui';
import { ScreenStub } from '../../../components/screen-stub';

/** Intel Shorts — short-form field video (post-MVP surface, Prompt 16). */
export default function ShortsPage() {
  return (
    <ScreenStub title="Intel Shorts" purpose="Short-form field video from correspondents.">
      <EmptyState
        icon="▶"
        title="Shorts are coming"
        body="This surface is reserved in the navigation architecture — content arrives with the Shorts feature phase."
      />
    </ScreenStub>
  );
}
