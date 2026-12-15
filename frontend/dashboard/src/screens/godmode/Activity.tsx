import { PageHead } from '../../components/ui';
import ActivityLog from './ActivityLog';

export default function Activity() {
  return (
    <>
      <PageHead
        title="Activity log"
        description="Everything that changed on the platform: who did it, what, and when. Filter it, page back through it, or download it for an audit."
      />
      <ActivityLog />
    </>
  );
}
