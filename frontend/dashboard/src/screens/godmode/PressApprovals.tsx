import { PageHead } from '../../components/ui';
import { PressQueue } from './Vendors';

export default function PressApprovals() {
  return (
    <>
      <PageHead
        title="Press approvals"
        description="Printing vendors register the presses they print on. Approve a press once you are happy with it; until then the vendor cannot accept print jobs on it."
      />
      <PressQueue />
    </>
  );
}
