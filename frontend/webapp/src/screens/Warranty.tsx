import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ErrorState } from '../components/ui/ErrorState';
import { KeyValueRow } from '../components/ui/KeyValueRow';
import { LoadingState } from '../components/ui/LoadingState';
import { TopBar } from '../components/ui/TopBar';
import { VerdictBadge } from '../components/ui/VerdictBadge';
import { WarrantyForm } from '../features/WarrantyForm';
import { useAsync } from '../hooks/useAsync';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useVerificationService } from '../hooks/useVerificationService';
import { formatDate } from '../lib/format';
import { resultForProduct } from '../lib/resultCache';
import type { WarrantyInput } from '../lib/types';

export function Warranty() {
  useDocumentTitle('Register warranty');
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const service = useVerificationService();
  const product = useAsync(() => service.getProduct(id), [service, id]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string>();
  const [registered, setRegistered] = useState<WarrantyInput>();
  const code = resultForProduct(id)?.code;

  const submit = async (input: WarrantyInput) => {
    setSubmitting(true);
    setError(undefined);
    try {
      await service.registerWarranty(input);
      setRegistered(input);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't register the warranty. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <TopBar title="Register warranty" />
      <div className="flex-1 px-[18px] pb-3 pt-[18px]">
        {product.status === 'loading' && <LoadingState label="Loading product" />}
        {product.status === 'error' && (
          <ErrorState
            title="We couldn't load this product"
            message={product.message}
            actionLabel="Back to home"
            onAction={() => navigate('/')}
          />
        )}
        {product.status === 'success' &&
          (registered ? (
            <div role="status" className="flex flex-col items-center gap-4 py-10 text-center">
              <VerdictBadge tone="ok" size="md" label="Done" />
              <div>
                <h2 className="text-[1.1rem] font-semibold">Warranty registered</h2>
                <p className="mt-1 text-[0.8rem] text-muted">Keep this page or take a picture of it.</p>
              </div>
              <dl className="m-0 w-full rounded-xl border border-line px-3.5 py-1 text-left">
                <KeyValueRow label="Product" value={product.data.name} />
                {code && <KeyValueRow label="Code on the pack" value={<span className="font-mono">{code}</span>} />}
                <KeyValueRow label="Name" value={registered.name} />
                <KeyValueRow label="Email" value={registered.email} />
                <KeyValueRow label="Bought on" value={formatDate(registered.purchaseDate)} />
              </dl>
              {/* replace: Back must not open the empty form, as if nothing had been saved. */}
              <Button onClick={() => navigate(`/product/${product.data.id}`, { replace: true })}>Back to product</Button>
            </div>
          ) : (
            <>
              <Card className="mb-4">
                <p className="text-[0.9rem] font-semibold">{product.data.name}</p>
                <p className="text-[0.72rem] text-muted">{code ? `Code ${code}` : 'From your scan'}</p>
              </Card>
              <WarrantyForm
                product={product.data}
                submitting={submitting}
                error={error}
                onSubmit={(input) => void submit(input)}
              />
            </>
          ))}
      </div>
    </>
  );
}
