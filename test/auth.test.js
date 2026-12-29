import test from 'node:test';
import assert from 'node:assert/strict';
import { isLedgerAdmin, session, signIn } from '../lib/auth.js';

test('requires the configured UID, email and password provider', async () => {
  process.env.FIREBASE_ADMIN_UID = 'account';
  process.env.FIREBASE_ADMIN_EMAIL = 'admin@example.com';
  const user = { uid: 'account', email: 'Admin@example.com', firebase: { sign_in_provider: 'password' } };
  assert.equal(isLedgerAdmin(user), true);
  assert.equal(isLedgerAdmin({ ...user, uid: 'other' }), false);
  assert.equal(isLedgerAdmin({ ...user, email: 'other@example.com' }), false);
  assert.equal(isLedgerAdmin({ ...user, firebase: {} }), false);
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = 'example';
  assert.equal(await session('invalid'), null);
  delete process.env.FIREBASE_ADMIN_UID;
  assert.equal(isLedgerAdmin(user), false);
  await assert.rejects(signIn('Admin@almahy', 'dummy'), /configuration/);
});
