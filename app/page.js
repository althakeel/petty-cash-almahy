import LedgerApp from '@/components/LedgerApp';
import { cookies } from 'next/headers';
import { cookieName, session } from '@/lib/auth';
import Login from '@/components/Login';

export default async function Page() {
  const user = await session((await cookies()).get(cookieName)?.value);
  return user ? <LedgerApp expires={user.exp} /> : <Login />;
}
