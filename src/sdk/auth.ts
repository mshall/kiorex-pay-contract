/**
 * Provider authentication helpers. Credentials are never configured inline: the control plane stores a SECRET REFERENCE, the host resolves it
 * through its secret store (WS4: AWS Secrets Manager, Huawei CSMS, local dev store) and hands the value to the adapter at call time.
 */
import { createHmac } from 'node:crypto';

/** A reference to a secret (never its value), for example `kiorly-pay/eg/paymob/eg-corporate/secret-key`. */
export interface SecretRef { ref: string; version?: string }
export interface SecretResolver { resolve(ref: SecretRef): Promise<string> }
export const isSecretRef = (v: unknown): v is SecretRef => !!v && typeof v === 'object' && typeof (v as SecretRef).ref === 'string' && (v as SecretRef).ref.length > 0;

export type AuthHeaders = (req: { method: string; path: string; body: string }) => Record<string, string>;
export const bearerAuth = (token: string): AuthHeaders => () => ({ authorization: `Bearer ${token}` });
/** Paymob style `Authorization: Token <key>`. */
export const tokenAuth = (token: string): AuthHeaders => () => ({ authorization: `Token ${token}` });
export const basicAuth = (user: string, pass: string): AuthHeaders => () => ({ authorization: `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}` });
export const headerKeyAuth = (header: string, key: string): AuthHeaders => () => ({ [header]: key });
/** Generic HMAC request signing: `<timestamp>.<METHOD>.<path>.<body>` signed with SHA-256, hex. Providers with their own scheme implement it in their wire module. */
export const hmacRequestAuth = (o: { keyId: string; secret: string; header?: string; now?: () => number }): AuthHeaders => ({ method, path, body }) => {
  const ts = String(Math.floor((o.now ?? Date.now)() / 1000));
  const sig = createHmac('sha256', o.secret).update(`${ts}.${method.toUpperCase()}.${path}.${body}`).digest('hex');
  return { [o.header ?? 'x-signature']: `keyId=${o.keyId},t=${ts},v1=${sig}` };
};
export const combineAuth = (...a: AuthHeaders[]): AuthHeaders => (r) => Object.assign({}, ...a.map((f) => f(r)));
