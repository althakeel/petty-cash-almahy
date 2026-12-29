import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

export const cookieName = process.env.NODE_ENV === 'production' ? '__Host-almahy' : 'almahy';
const email = () => (process.env.FIREBASE_ADMIN_EMAIL || 'admin@almahy.com').trim().toLowerCase();

export function isLedgerAdmin(user) {
  const uid = process.env.FIREBASE_ADMIN_UID?.trim();
  return Boolean(uid && user?.uid === uid && user.email?.toLowerCase() === email()
    && user.firebase?.sign_in_provider === 'password');
}

export async function session(token) {
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  if (!token || !projectId || !process.env.FIREBASE_ADMIN_UID) return null;
  try {
    const app = getApps().find(a => a.name === 'ledger') || initializeApp({ projectId }, 'ledger');
    const user = await getAuth(app).verifyIdToken(token);
    return isLedgerAdmin(user) ? user : null;
  } catch {
    return null;
  }
}

export async function signIn(username, password) {
  const key = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
  if (!key || !process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || !process.env.FIREBASE_ADMIN_UID?.trim()) {
    throw new Error('Incomplete Firebase configuration');
  }
  if (typeof username !== 'string' || username.trim().toLowerCase() !== 'admin@almahy'
    || typeof password !== 'string' || !password) return null;
  const response = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + encodeURIComponent(key), {
    method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email(), password, returnSecureToken: true }),
  });
  if (response.status === 400) return null;
  if (!response.ok) throw new Error('Firebase unavailable');
  const { idToken } = await response.json();
  const user = await session(idToken);
  return user ? { idToken, expires: user.exp } : null;
}
