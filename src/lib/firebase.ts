import { getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

// Primary Google Sign-In requests ONLY basic identity scopes (email/profile) so any
// Google account with the app link can sign in without hitting restricted Gmail OAuth gates.
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Optional read-only Gmail scope requested ONLY when the user explicitly clicks
// "Connect Gmail" inside Ingestion Hub.
export const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
];

// In-memory only cache for the OAuth access token (never stored in localStorage/sessionStorage).
let cachedAccessToken: string | null = null;

export function getGmailAccessToken(): string | null {
  return cachedAccessToken;
}

export function clearGmailAccessToken(): void {
  cachedAccessToken = null;
}

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
} as const;

export type OperationTypeValue = (typeof OperationType)[keyof typeof OperationType];

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationTypeValue;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationTypeValue,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<{
  reachable: boolean;
  errorMessage?: string;
}> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { reachable: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return { reachable: false, errorMessage: 'Firestore client appears offline. Check Firebase config.' };
    }
    return { reachable: true };
  }
}

export function formatAuthErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';

  if (code === 'auth/unauthorized-domain' || raw.includes('auth/unauthorized-domain')) {
    return 'This website domain is not yet authorized in Firebase Authentication → Settings → Authorized domains.';
  }
  if (code === 'auth/popup-blocked' || raw.includes('auth/popup-blocked')) {
    return 'Your browser blocked the Google sign-in popup. Please allow popups for this site and try again.';
  }
  if (code === 'auth/popup-closed-by-user' || raw.includes('auth/popup-closed-by-user')) {
    return 'Sign-in window was closed before completing login. Please try again.';
  }
  if (code === 'auth/network-request-failed' || raw.includes('auth/network-request-failed')) {
    return 'Network error while reaching Google sign-in. Check your connection and try again.';
  }
  if (/access_denied|403|not completed the google verification/i.test(raw)) {
    return 'Google blocked access to this account during sign-in (OAuth consent screen may still be in Testing mode or requesting restricted Gmail access).';
  }
  return raw || 'Sign-in was cancelled or blocked.';
}

export async function signInWithGoogle(loginHint?: string): Promise<{
  user: User;
  accessToken: string | null;
}> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters(
    loginHint ? { login_hint: loginHint } : { prompt: 'select_account' }
  );
  const result = await signInWithPopup(auth, provider);
  return { user: result.user, accessToken: cachedAccessToken };
}

export async function connectGmailAccount(loginHint?: string): Promise<{
  email: string;
  accessToken: string;
}> {
  const secondaryAppName = 'secondary-gmail-auth';
  const existingApps = getApps();
  const secondaryApp =
    existingApps.find((a) => a.name === secondaryAppName) ||
    initializeApp(firebaseConfig, secondaryAppName);
  const secondaryAuth = getAuth(secondaryApp);
  const secondaryProvider = new GoogleAuthProvider();
  for (const scope of GMAIL_SCOPES) {
    secondaryProvider.addScope(scope);
  }
  secondaryProvider.setCustomParameters(
    loginHint ? { login_hint: loginHint } : { prompt: 'select_account' }
  );

  const result = await signInWithPopup(secondaryAuth, secondaryProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken;
  const email = result.user.email || 'Connected Gmail Account';

  // Immediately sign out secondaryAuth so it never persists or conflicts with primary Firestore auth.
  await signOut(secondaryAuth);

  if (!accessToken) {
    throw new Error('Could not obtain a Gmail access token from that Google account.');
  }
  return { email, accessToken };
}

export async function connectSecondaryGmailAccount(): Promise<{
  email: string;
  accessToken: string;
}> {
  return connectGmailAccount();
}

export async function signOutUser() {
  cachedAccessToken = null;
  return signOut(auth);
}
