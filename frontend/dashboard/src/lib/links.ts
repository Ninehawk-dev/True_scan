/** What people type as a contact, such as a phone number or a mail address, as a link a phone can open. */
export function asContactLink(typed: string): string {
  const text = typed.trim();
  if (/^\+?[\d(][\d\s()-]{5,}$/.test(text)) return `tel:${text.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim()}`;
  if (/^[^\s@:/]+@[^\s@/]+\.[^\s@/]+$/.test(text)) return `mailto:${text}`;
  return asWebLink(text);
}

/** "www.shop.in/recall" as the address it means. Anything else stays as it was typed. */
export function asWebLink(typed: string): string {
  const text = typed.trim();
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(\/\S*)?$/i.test(text) ? `https://${text}` : text;
}
