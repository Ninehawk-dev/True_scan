import { cloneElement, type ReactElement, type ReactNode } from 'react';

interface ControlProps {
  id?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
}

/** One labelled control: label above, help below, and the problem under the field it belongs to. */
export default function Field({
  id,
  label,
  optional,
  hint,
  error,
  children,
}: {
  id: string;
  label: ReactNode;
  optional?: boolean;
  hint?: ReactNode;
  /** Shown under the control in red. Pass it only after the person has tried to send the form. */
  error?: string | null | false;
  children: ReactElement<ControlProps>;
}) {
  const note = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div className="field">
      <label htmlFor={id}>
        {label}
        {optional ? ' (optional)' : ''}
      </label>
      {cloneElement(children, { id, 'aria-invalid': error ? true : undefined, 'aria-describedby': note })}
      {error ? (
        <span className="field-error" id={note}>
          {error}
        </span>
      ) : hint ? (
        <span className="hint" id={note}>
          {hint}
        </span>
      ) : null}
    </div>
  );
}

/** After a form was refused: puts the cursor in the first field that needs a look. */
export function showFirstProblem(form: HTMLElement | null): void {
  // Once the red marks are on the page, not before.
  setTimeout(() => form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0);
}

/** Why the server refused a form, above its buttons. */
export function FormError({ message }: { message: string | null | undefined }) {
  return message ? (
    <p className="notice error" role="alert">
      {message}
    </p>
  ) : null;
}
