const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The server's own rule for a mail address (backend app.py), so it is said here in plain words first. */
export function isEmail(value: string): boolean {
  return EMAIL.test(value.trim());
}
