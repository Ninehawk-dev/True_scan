import { useId, useState, type FormEvent } from 'react';
import { Button } from '../components/ui/Button';
import { INPUT_CLASS, LABEL_CLASS } from '../components/ui/classes';
import { todayIso } from '../lib/format';
import type { Product, WarrantyInput } from '../lib/types';

interface WarrantyFormProps {
  product: Product;
  submitting: boolean;
  error?: string;
  onSubmit: (input: WarrantyInput) => void;
}

export function WarrantyForm({ product, submitting, error, onSubmit }: WarrantyFormProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [purchaseDate, setPurchaseDate] = useState('');
  const nameId = useId();
  const emailId = useId();
  const dateId = useId();
  const noteId = useId();

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmit({ productId: product.id, name: name.trim(), email: email.trim(), purchaseDate });
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
      <div>
        <label htmlFor={nameId} className={LABEL_CLASS}>
          Full name
        </label>
        <input
          id={nameId}
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Your name"
          autoComplete="name"
          className={INPUT_CLASS}
        />
      </div>
      <div>
        <label htmlFor={emailId} className={LABEL_CLASS}>
          Email
        </label>
        <input
          id={emailId}
          type="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@email.com"
          autoComplete="email"
          inputMode="email"
          className={INPUT_CLASS}
        />
      </div>
      <div>
        <label htmlFor={dateId} className={LABEL_CLASS}>
          Purchase date
        </label>
        <input
          id={dateId}
          type="date"
          required
          value={purchaseDate}
          onChange={(event) => setPurchaseDate(event.target.value)}
          min={product.mfgDate}
          max={todayIso()}
          aria-describedby={noteId}
          className={INPUT_CLASS}
        />
      </div>

      {error && (
        <p role="alert" className="text-[0.8rem] text-bad-ink">
          {error}
        </p>
      )}

      <Button type="submit" disabled={submitting}>
        {submitting ? 'Activating…' : 'Activate warranty'}
      </Button>
      <p id={noteId} className="text-center text-[0.72rem] text-muted">
        Warranty runs from your purchase date.
      </p>
    </form>
  );
}
