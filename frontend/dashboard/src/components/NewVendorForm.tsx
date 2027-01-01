import { useState, type FormEvent } from 'react';
import { temporaryPassword } from '../lib/format';
import { useAction } from '../lib/hooks';
import type { NewVendor } from '../lib/types';

export interface NewVendorBody {
  name: string;
  admin_username: string;
  admin_name: string | null;
  admin_password: string;
}

const blank = () => ({ name: '', admin_username: '', admin_name: '', admin_password: temporaryPassword() });

/**
 * A printing company that isn't on TrueScan yet, with the person there who signs in first. Used by the
 * platform's staff and by a brand. `onCreated` also gets the temporary password, to show it once.
 */
export default function NewVendorForm({
  title,
  submitLabel,
  usernameHint,
  note,
  hidden,
  create,
  onCreated,
}: {
  title: string;
  submitLabel: string;
  usernameHint?: string;
  note: string;
  /** While the last vendor's sign-in details are on the page: two passwords must not stand side by side. */
  hidden?: boolean;
  create(body: NewVendorBody): Promise<NewVendor>;
  onCreated(created: NewVendor, password: string): void;
}) {
  const [form, setForm] = useState(blank);
  const action = useAction();

  async function submit(event: FormEvent) {
    event.preventDefault();
    const password = form.admin_password;
    const created = await action.run(() =>
      create({ name: form.name.trim(), admin_username: form.admin_username.trim(), admin_name: form.admin_name.trim() || null, admin_password: password }),
    );
    if (!created) return;
    setForm(blank());
    onCreated(created, password);
  }

  return (
    <form hidden={hidden} className="panel grid" style={{ gap: 12, display: hidden ? 'none' : undefined }} onSubmit={submit} aria-labelledby="new-vendor-title">
      <h3 id="new-vendor-title">{title}</h3>
      <div className="field">
        <label htmlFor="vendor-name">Company name</label>
        <input id="vendor-name" maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </div>
      <div className="field">
        <label htmlFor="vendor-admin-user">First admin: username or email</label>
        <input
          id="vendor-admin-user"
          autoCapitalize="none"
          spellCheck={false}
          aria-describedby={usernameHint ? 'vendor-admin-user-hint' : undefined}
          value={form.admin_username}
          onChange={(e) => setForm({ ...form, admin_username: e.target.value })}
        />
        {usernameHint ? (
          <span id="vendor-admin-user-hint" className="hint">
            {usernameHint}
          </span>
        ) : null}
      </div>
      <div className="field">
        <label htmlFor="vendor-admin-name">First admin: name</label>
        <input id="vendor-admin-name" maxLength={120} value={form.admin_name} onChange={(e) => setForm({ ...form, admin_name: e.target.value })} />
      </div>
      <div className="field">
        <label htmlFor="vendor-admin-pass">Temporary password</label>
        <div style={{ display: 'flex', gap: 6 }}>
          <input id="vendor-admin-pass" className="mono" autoComplete="off" value={form.admin_password} onChange={(e) => setForm({ ...form, admin_password: e.target.value })} />
          <button type="button" className="btn small" onClick={() => setForm({ ...form, admin_password: temporaryPassword() })}>
            New
          </button>
        </div>
      </div>
      {action.error ? (
        <p className="notice error" role="alert">
          {action.error}
        </p>
      ) : null}
      <button type="submit" className="btn primary" disabled={action.busy || !form.name.trim() || form.admin_username.trim().length < 3 || form.admin_password.length < 10}>
        {action.busy ? 'Creating…' : submitLabel}
      </button>
      <p className="small muted">{note}</p>
    </form>
  );
}
