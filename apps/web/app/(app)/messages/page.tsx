import { EmptyState } from '@our-intel/ui';
import { ScreenStub } from '../../../components/screen-stub';
import { IMessages } from '../../../components/icons';

/** Messages — direct threads between users. */
export default function MessagesPage() {
  return (
    <ScreenStub title="Messages" purpose="Private threads with correspondents and sources.">
      <EmptyState
        icon={<IMessages size={30} />}
        title="No conversations yet"
        body="Message correspondents directly — threads are private and encrypted at rest."
      />
    </ScreenStub>
  );
}
