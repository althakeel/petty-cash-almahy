import { createSign } from 'node:crypto';
import { ceoSheet, parseCsv, parseSheetUrl, sheetLink } from './sheet.js';

const cache = globalThis.__pettyCashGoogle ?? (globalThis.__pettyCashGoogle = {});

export class SheetError extends Error {}

export function serviceAccountEmail() {
  return process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL && process.env.GOOGLE_PRIVATE_KEY ? process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL : '';
}

async function accessToken() {
  if (cache.token && cache.expires > Date.now() + 60000) return cache.token;
  const now = Math.floor(Date.now() / 1000);
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc({
    iss: serviceAccountEmail(),
    scope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })}`;
  const key = process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n');
  const signature = createSign('RSA-SHA256').update(unsigned).sign(key, 'base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new SheetError('بيانات حساب خدمة Google غير صحيحة.');
  cache.token = data.access_token;
  cache.expires = Date.now() + data.expires_in * 1000;
  return cache.token;
}

async function fetchWithServiceAccount({ id, gid }) {
  const headers = { Authorization: `Bearer ${await accessToken()}` };
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${id}`;
  const metaRes = await fetch(`${base}?fields=sheets.properties(sheetId,title)`, { headers, cache: 'no-store', signal: AbortSignal.timeout(10000) });
  if (!metaRes.ok) throw new SheetError(`تعذر فتح الشيت. شاركه مع ${serviceAccountEmail()}.`);
  const { sheets } = await metaRes.json();
  const sheet = (gid ? sheets.find((s) => String(s.properties.sheetId) === gid) : sheets[0])?.properties;
  if (!sheet) throw new SheetError('لم أجد هذه الصفحة داخل الشيت.');
  const range = encodeURIComponent(`'${sheet.title.replace(/'/g, "''")}'`);
  const res = await fetch(`${base}/values/${range}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`, {
    headers, cache: 'no-store', signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new SheetError('تعذر قراءة بيانات الشيت.');
  return (await res.json()).values || [];
}

async function fetchPublic({ id, gid }) {
  const url = `https://docs.google.com/spreadsheets/d/${id}/export?format=csv${gid ? `&gid=${gid}` : ''}`;
  const res = await fetch(url, { cache: 'no-store', redirect: 'follow', signal: AbortSignal.timeout(10000) });
  const type = res.headers.get('content-type') || '';
  if (!res.ok || type.includes('text/html')) {
    throw new SheetError('تعذر فتح الشيت. اجعل المشاركة «أي شخص لديه الرابط» بصلاحية عرض، وتأكد من صحة الرابط.');
  }
  const text = await res.text();
  if (text.length > 10 * 1024 * 1024) throw new SheetError('الشيت كبير جداً.');
  return parseCsv(text);
}

export const sheetPush = () => ['xlsx-push', 'sheet-push'].includes(process.env.GOOGLE_SHEET_MODE);

export function scriptSheetUrl() {
  if (process.env.GOOGLE_SHEET_MODE === 'sheet-push') return sheetLink(ceoSheet);
  const sheet = parseSheetUrl(process.env.GOOGLE_SHEET_URL);
  return (sheetPush() || process.env.GOOGLE_APPS_SCRIPT_URL) && sheet ? sheetLink(sheet) : '';
}

async function fetchScript(sheet) {
  const secret = process.env.GOOGLE_APPS_SCRIPT_SECRET;
  if (!secret || !scriptSheetUrl() || scriptSheetUrl() !== sheetLink(sheet)) {
    throw new SheetError('تحقق من رابط الشيت ومفتاح Apps Script في إعدادات الخادم.');
  }
  const url = new URL(process.env.GOOGLE_APPS_SCRIPT_URL);
  if (url.origin !== 'https://script.google.com' || !/^\/macros\/s\/[\w-]+\/exec$/.test(url.pathname)) {
    throw new SheetError('رابط Apps Script غير صالح.');
  }
  const response = await fetch(url, {
    method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(20000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret, id: sheet.id, gid: sheet.gid || '' }),
  });
  if (response.headers.get('content-type')?.includes('text/html')) {
    const html = await response.text();
    if (/doPost/.test(html) && /Script function not found|تعذر العثور على دالة النص البرمجي/i.test(html)) {
      throw new SheetError('دالة doPost غير موجودة في النسخة المنشورة. احفظ Code.gs وانشر إصدارًا جديدًا من تطبيق الويب.');
    }
    throw new SheetError('تحقق من صلاحيات الوصول إلى تطبيق الويب في Apps Script.');
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.status !== 'success' || !Array.isArray(result.rows)
    || !result.rows.length || !result.rows.every(Array.isArray)) {
    throw new SheetError('تعذر قراءة الشيت. تحقق من نشر Apps Script والصلاحيات والمفتاح.');
  }
  return result.rows;
}

export async function fetchSheetRows(sheet) {
  try {
    if (sheetPush()) {
      if (sheetLink(sheet) !== scriptSheetUrl()) throw new SheetError('Use the configured workbook and tab.');
      const { getStore } = await import('./store.js');
      const store = await getStore();
      const rows = await store.excelRows?.(scriptSheetUrl());
      if (!rows) throw new SheetError('Run the Apps Script setup first. Sync requires Supabase.');
      return rows;
    }
    if (process.env.GOOGLE_APPS_SCRIPT_URL) return await fetchScript(sheet);
    return serviceAccountEmail() ? await fetchWithServiceAccount(sheet) : await fetchPublic(sheet);
  } catch (err) {
    if (err instanceof SheetError) throw err;
    console.error(err);
    throw new SheetError('تعذر الاتصال بـ Google Sheets. حاول مرة أخرى.');
  }
}
