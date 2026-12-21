const UUID_PATTERN = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** Extract an Omni entity id from a scanned QR payload: raw UUID, ?entity=<id>, or /entity/<id>. */
export function parseEntityIdFromQr(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  if (UUID_PATTERN.test(text)) return text;
  try {
    const url = new URL(text);
    const param = url.searchParams.get('entity');
    if (param && UUID_PATTERN.test(param)) return param;
    const parts = url.pathname.split('/').filter(Boolean);
    const last = parts[parts.length - 1] ?? '';
    if (UUID_PATTERN.test(last) && parts[parts.length - 2] === 'entity') return last;
    if (UUID_PATTERN.test(last)) return last;
  } catch {
    const match = text.match(/entity=([0-9a-fA-F-]{36})/);
    if (match && UUID_PATTERN.test(match[1])) return match[1];
  }
  return null;
}
