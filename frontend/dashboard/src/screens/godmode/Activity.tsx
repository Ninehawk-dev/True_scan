import { PageHead } from '../../components/ui';
import { AuditPanel } from './Vendors';

export default function Activity() {
  return (
    <>
      <PageHead
        title="Activity log"
        description="A permanent record of sign-ins, account changes, vendor and press decisions, and print-job steps. Nobody can edit it without it showing."
      />
      <AuditPanel />
    </>
  );
}
