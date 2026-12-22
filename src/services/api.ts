import { toast } from 'sonner';

const base = (import.meta.env.VITE_API_URL || '/api').replace(/\/+$/, '');
const sessionKey = 'medstock.session.' + base;
export const session = () => sessionStorage.getItem(sessionKey);
export function setSession(value?: string) {
  if (session() !== (value ?? null)) window.dispatchEvent(new Event('medstock-session-change'));
  if (value) sessionStorage.setItem(sessionKey, value);
  else sessionStorage.removeItem(sessionKey);
}

export function showError(error: unknown) {
  toast.error(error instanceof Error ? error.message : 'Request failed');
}
export async function api<T>(path: string, method = 'GET', data?: unknown, key?: string): Promise<T> {
  const token = session();
  const headers = new Headers();
  if (token && path !== '/auth/login') headers.set('Authorization', 'Bearer ' + token);
  if (key) headers.set('Idempotency-Key', key);
  const body = data instanceof Blob ? data : JSON.stringify(data);
  if (typeof body === 'string') headers.set('Content-Type', 'application/json');
  const response = await fetch(base + path, {
    headers,
    method,
    body,
    cache: 'no-store',
    signal: AbortSignal.timeout(data instanceof Blob ? 160000 : 45000),
  });
  const payload = await response.json().catch(() => null);
  if (path !== '/auth/login' && token !== session()) throw Error('Session changed');
  if (response.status === 401 && token && path !== '/auth/login')
    window.dispatchEvent(new Event('medstock-expired'));
  if (!response.ok) {
    const field = payload?.fields?.[0];
    const message = field ? field.path.join('.') + ' · ' + field.message : payload?.error;
    throw Object.assign(Error(message || 'Request failed (' + response.status + ')'), {
      status: response.status,
    });
  }
  if (payload === null) throw Error('Incomplete server response');
  return payload;
}

// Retain only an opaque fingerprint and a random key for an ambiguous outcome.
// Even after a reload, the same staff member can safely retry an identical request.
const active = new Set<string>();
export async function write<T>(staff: string, path: string, method: string, data?: unknown): Promise<T> {
  const token = session();
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify([base, staff, method, path, data])),
  );
  const slot = 'medstock.retry.' + Array.from(new Uint8Array(hash)).join('.');
  if (!token || token !== session()) throw Error('Sign in again');
  if (active.has(slot)) throw Error('Save already in progress');
  const key = sessionStorage.getItem(slot) || crypto.randomUUID();
  sessionStorage.setItem(slot, key);
  active.add(slot);
  try {
    const result = await api<T>(path, method, data, key);
    sessionStorage.removeItem(slot);
    return result;
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status && status < 500) sessionStorage.removeItem(slot);
    if (!status || status >= 500)
      throw Error('Save could not be confirmed. Retry with the same details.');
    throw error;
  } finally {
    active.delete(slot);
  }
}
