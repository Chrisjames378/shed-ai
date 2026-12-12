import { initializeApp } from 'firebase/app';
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export const SHEETS_SCOPES = ['https://www.googleapis.com/auth/spreadsheets'] as const;

function buildGoogleProvider(includeSheetsScope: boolean): GoogleAuthProvider {
  const p = new GoogleAuthProvider();
  if (includeSheetsScope) {
    for (const scope of SHEETS_SCOPES) {
      p.addScope(scope);
    }
  }
  p.setCustomParameters({
    prompt: 'select_account',
  });
  return p;
}

const sheetsProvider = buildGoogleProvider(true);
const basicProvider = buildGoogleProvider(false);

let isSigningIn = false;
let activeSignInPromise: Promise<GoogleSignInResult> | null = null;
// In-memory cache only for Google Workspace OAuth token (never localStorage/sessionStorage)
let cachedAccessToken: string | null = null;

export interface GoogleSignInResult {
  user: User | null;
  accessToken: string | null;
  redirected?: boolean;
}

export class AuthFlowError extends Error {
  code: string;
  isIframe: boolean;

  constructor(message: string, code: string, isIframe = false) {
    super(message);
    this.code = code;
    this.isIframe = isIframe;
  }
}

export function isInsideIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

export function formatAuthError(error: unknown): AuthFlowError {
  if (error instanceof AuthFlowError) return error;

  const errObj =
    error && typeof error === 'object'
      ? (error as { code?: string; message?: string })
      : {};
  const code = typeof errObj.code === 'string' ? errObj.code : 'auth/unknown';
  const rawMessage = typeof errObj.message === 'string' ? errObj.message : String(error);
  const inIframe = isInsideIframe();

  switch (code) {
    case 'auth/popup-blocked':
      return new AuthFlowError(
        inIframe
          ? 'Your mobile browser blocked the Google sign-in popup inside this preview frame. Open the app in a full browser tab or allow popups for this site.'
          : 'Your browser blocked the Google sign-in popup. Allow popups or tap Use Redirect Sign-In below.',
        code,
        inIframe
      );
    case 'auth/popup-closed-by-user':
      return new AuthFlowError(
        'Google sign-in window was closed before completing sign-in. Tap Sign in with Google to try again.',
        code,
        inIframe
      );
    case 'auth/cancelled-popup-request':
      return new AuthFlowError(
        'Another sign-in popup was already open. Wait a moment and tap Sign in with Google once.',
        code,
        inIframe
      );
    case 'auth/unauthorized-domain': {
      const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
      return new AuthFlowError(
        `Domain "${host}" is not authorized in Firebase Authentication. Add it under Firebase Auth Authorized Domains or open the primary dev URL.`,
        code,
        inIframe
      );
    }
    case 'auth/operation-not-supported-in-this-environment':
    case 'auth/web-storage-unsupported':
      return new AuthFlowError(
        'This mobile browser or in-app view blocks third-party sign-in storage. Open the link in Chrome or use Redirect Sign-In.',
        code,
        inIframe
      );
    case 'auth/network-request-failed':
      return new AuthFlowError(
        'Network error contacting Google Sign-In. Check your mobile data or Wi-Fi and try again.',
        code,
        inIframe
      );
    default:
      return new AuthFlowError(rawMessage || 'Google sign-in failed.', code, inIframe);
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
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
  operationType: OperationType,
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
        auth.currentUser?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<{ online: boolean; error?: string }> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { online: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('the client is offline')) {
      console.error('Firestore offline error: check Firebase configuration.');
      return { online: false, error: message };
    }
    // Permission denied on test/connection proves server connectivity is active
    return { online: true };
  }
}

export function initAuth(
  onAuthChange: (state: { user: User | null; accessToken: string | null; ready: boolean }) => void,
  onRedirectError?: (error: AuthFlowError) => void
) {
  let cancelled = false;

  getRedirectResult(auth)
    .then((result) => {
      if (cancelled || !result?.user) return;
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (credential?.accessToken) {
        cachedAccessToken = credential.accessToken;
      }
      onAuthChange({ user: result.user, accessToken: cachedAccessToken, ready: true });
    })
    .catch((err) => {
      if (cancelled) return;
      console.error('Redirect sign-in error:', err);
      onRedirectError?.(formatAuthError(err));
    });

  return (() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      if (user) {
        if (!isSigningIn) {
          onAuthChange({ user, accessToken: cachedAccessToken, ready: true });
        }
      } else {
        cachedAccessToken = null;
        onAuthChange({ user: null, accessToken: null, ready: true });
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  })();
}

export async function googleSignIn(options?: {
  includeSheetsScope?: boolean;
}): Promise<GoogleSignInResult> {
  if (activeSignInPromise) {
    return activeSignInPromise;
  }

  const includeSheets = options?.includeSheetsScope !== false;
  const targetProvider = includeSheets ? sheetsProvider : basicProvider;

  activeSignInPromise = (async () => {
    try {
      isSigningIn = true;
      const result = await signInWithPopup(auth, targetProvider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      const token = credential?.accessToken ?? null;
      if (token) {
        cachedAccessToken = token;
      }
      return { user: result.user, accessToken: cachedAccessToken };
    } catch (err) {
      const formatted = formatAuthError(err);
      // On mobile browsers outside an iframe, automatically fall back to redirect when popups are blocked
      if (
        (formatted.code === 'auth/popup-blocked' ||
          formatted.code === 'auth/operation-not-supported-in-this-environment') &&
        !isInsideIframe()
      ) {
        await signInWithRedirect(auth, targetProvider);
        return { user: null, accessToken: null, redirected: true };
      }
      throw formatted;
    } finally {
      isSigningIn = false;
      activeSignInPromise = null;
    }
  })();

  return activeSignInPromise;
}

export async function googleSignInWithRedirect(includeSheetsScope = true): Promise<void> {
  const targetProvider = includeSheetsScope ? sheetsProvider : basicProvider;
  await signInWithRedirect(auth, targetProvider);
}

export function getAccessToken(): string | null {
  return cachedAccessToken;
}

export function clearAccessToken(): void {
  cachedAccessToken = null;
}

export async function logout(): Promise<void> {
  cachedAccessToken = null;
  await signOut(auth);
}
