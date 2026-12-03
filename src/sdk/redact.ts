/**
 * Redaction for logs, errors, traces and stored provider payloads. Keys that look like secrets are masked whatever their value; card numbers
 * (13-19 digits passing Luhn) inside any string keep only their last four; CVV-like keys are dropped. No medical data should ever reach a
 * provider payload in the first place: redaction is the second line, not the first.
 */
const SECRET_KEY = /(secret|password|passwd|token|api[-_]?key|apikey|^authorization$|hmac|signature|private[-_]?key|credential|cookie|client[-_]?secret|^pin$|^otp$)/i;
const DROP_KEY = /^(cvv|cvc|cvv2|cvc2|cid|security[-_]?code|card[-_]?code)$/i;
const PAN_KEY = /^(pan|card[-_]?number|cardnumber|number|account[-_]?number|iban)$/i;
export const REDACTED = '[REDACTED]';

export function luhnValid(digits: string): boolean {
  let sum = 0; let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) { let d = digits.charCodeAt(i) - 48; if (dbl) { d *= 2; if (d > 9) d -= 9; } sum += d; dbl = !dbl; }
  return sum % 10 === 0;
}
/** Mask anything that looks like a PAN (13-19 digits, optional spaces or dashes, Luhn-valid) to `****1234`. */
export function maskPans(s: string): string {
  return s.replace(/\b(?:\d[ -]?){12,18}\d\b/g, (m) => { const d = m.replace(/\D/g, ''); return d.length >= 13 && d.length <= 19 && luhnValid(d) ? `****${d.slice(-4)}` : m; });
}
export const maskTail = (v: string, keep = 4) => (v.length <= keep ? '*'.repeat(v.length) : `${'*'.repeat(Math.min(8, v.length - keep))}${v.slice(-keep)}`);

export interface RedactOptions { extraSecretKeys?: RegExp; maxDepth?: number; /** Exact secret values that must never appear (resolved credentials): replaced wherever they occur. */ knownSecrets?: readonly string[] }

export function redactString(s: string, o: RedactOptions = {}): string {
  let out = maskPans(s);
  for (const k of o.knownSecrets ?? []) if (k && k.length >= 4) out = out.split(k).join(REDACTED);
  return out;
}

/** Deep copy with secrets masked. Never mutates the input. Cycles become "[Circular]". */
export function redact<T>(value: T, o: RedactOptions = {}): T {
  const max = o.maxDepth ?? 12; const seen = new WeakSet<object>();
  const walk = (v: unknown, key: string | null, depth: number): unknown => {
    if (key !== null) {
      if (DROP_KEY.test(key)) return undefined;
      if (SECRET_KEY.test(key) || o.extraSecretKeys?.test(key)) return v === undefined || v === null || v === '' ? v : REDACTED;
      if (PAN_KEY.test(key) && (typeof v === 'string' || typeof v === 'number')) { const d = String(v).replace(/\D/g, ''); return d.length >= 8 ? maskTail(d) : v; }
    }
    if (typeof v === 'string') return redactString(v, o);
    if (v === null || typeof v !== 'object') return v;
    if (seen.has(v as object)) return '[Circular]';
    if (depth >= max) return '[Truncated]';
    seen.add(v as object);
    if (Array.isArray(v)) return v.map((x) => walk(x, null, depth + 1));
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) { const r = walk(x, k, depth + 1); if (r !== undefined) out[k] = r; }
    return out;
  };
  return walk(value, null, 0) as T;
}
export const redactHeaders = (h: Record<string, string | undefined>, o: RedactOptions = {}): Record<string, string> =>
  Object.fromEntries(Object.entries(h).filter(([, v]) => v !== undefined).map(([k, v]) => [k, SECRET_KEY.test(k) || /^x-.*-key$/i.test(k) ? REDACTED : redactString(String(v), o)]));
