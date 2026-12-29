import { auth } from './firebase.ts';

/**
 * Authenticated fetch wrapper for backend /api/* endpoints.
 * Attaches the current Firebase Auth ID token in Authorization: Bearer <token>
 * while preserving caller headers such as Content-Type and X-Gmail-Access-Token.
 */
export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with Google to use this feature.');
  }
  const idToken = await user.getIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${idToken}`);
  return fetch(input, {
    ...init,
    headers,
  });
}
