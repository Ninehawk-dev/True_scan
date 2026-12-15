import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ErrorState } from '../components/ui/ErrorState';
import { LoadingState } from '../components/ui/LoadingState';
import { Placeholder } from '../components/ui/Placeholder';
import { TopBar } from '../components/ui/TopBar';
import { VerdictBadge } from '../components/ui/VerdictBadge';
import { WarrantyForm } from '../features/WarrantyForm';
import { useAsync } from '../hooks/useAsync';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useVerificationService } from '../hooks/useVerificationService';
import type { WarrantyInput } from '../lib/types';

export function Warranty() {
  useDocumentTitle('Register warranty');
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const service = useVerificationService();
  const product = useAsync(() => service.getProduct(id), [service, id]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string>();
  const [activated, setActivated] = useState(false);

  const submit = async (input: WarrantyInput) => {
    setSubmitting(true);
    setError(undefined);
    try {
      await service.registerWarranty(input);
      setActivated(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't activate the warranty. Try again.");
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
          (activated ? (
            <div role="status" className="flex flex-col items-center gap-4 py-10 text-center">
              <VerdictBadge tone="ok" size="md" label="Activated" />
              <div>
                <h2 className="text-[1.1rem] font-semibold">Warranty activated</h2>
                <p className="mt-1 text-[0.8rem] text-muted">
                  {product.data.name}. The warranty runs from your purchase date.
                </p>
              </div>
              <Button onClick={() => navigate(`/product/${product.data.id}`)}>Back to product</Button>
            </div>
          ) : (
            <>
              <Card className="mb-4">
                <div className="flex items-center gap-3">
                  <Placeholder decorative className="h-12 w-12 flex-none" />
                  <div>
                    <p className="text-[0.9rem] font-semibold">{product.data.name}</p>
                    <p className="text-[0.72rem] text-muted">Auto-filled from your scan</p>
                  </div>
                </div>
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
