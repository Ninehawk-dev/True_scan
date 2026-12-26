/** The kind of phone this browser runs on, for the bench only; '' on anything else. */
export function phoneName(userAgent: string = navigator.userAgent): string {
  if (/iPhone|iPad/.test(userAgent)) return 'iPhone';
  return /Android/.test(userAgent) ? 'Android' : '';
}
