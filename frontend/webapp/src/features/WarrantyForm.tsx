import { useId, useState, type FormEvent } from 'react';
import { Button } from '../components/ui/Button';
import { INPUT_CLASS, LABEL_CLASS } from '../components/ui/classes';
import { isEmail } from '../lib/email';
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
  const [emailError, setEmailError] = useState<string>();
  const nameId = useId();
  const emailId = useId();
  const emailErrorId = useId();
  const dateId = useId();
  const noteId = useId();

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isEmail(email)) {
      setEmailError('Check your email address. It should look like name@example.com.');
      document.getElementById(emailId)?.focus();
      return;
    }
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
          onChange={(event) => {
            setEmail(event.target.value);
            setEmailError(undefined);
          }}
          placeholder="you@email.com"
          autoComplete="email"
          inputMode="email"
          aria-invalid={emailError ? true : undefined}
          aria-describedby={emailError ? emailErrorId : undefined}
          className={INPUT_CLASS}
        />
        {emailError && (
          <p id={emailErrorId} role="alert" className="mt-1.5 text-[0.76rem] text-bad-ink">
            {emailError}
          </p>
        )}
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
        {submitting ? 'Registering…' : 'Register warranty'}
      </Button>
      <p id={noteId} className="text-center text-[0.72rem] text-muted">
        Warranty runs from your purchase date.
      </p>
    </form>
  );
}
