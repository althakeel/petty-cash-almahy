import { NextResponse } from 'next/server';
import { cookieName, signIn } from '@/lib/auth';

function reply(status, login) {
  const response = NextResponse.json({ ok: status === 200 }, { status, headers: { 'Cache-Control': 'no-store' } });
  if (status === 200) response.cookies.set(cookieName, login?.idToken || '', {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production',
    path: '/', maxAge: login ? Math.max(0, login.expires - Math.floor(Date.now() / 1000)) : 0,
  });
  return response;
}

export async function POST(request) {
  const origin = request.headers.get('origin');
  const host = request.headers.get('host');
  if (!(origin === 'https://' + host || (process.env.NODE_ENV !== 'production' && origin === 'http://' + host)) ||
      !request.headers.get('content-type')?.startsWith('application/json')) return reply(403);
  try {
    const body = await request.json();
    if (body.logout === true) return reply(200);
    const login = await signIn(body.username, body.password);
    return login ? reply(200, login) : reply(401);
  } catch {
    return reply(503);
  }
}
