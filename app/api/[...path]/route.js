import { cookieName, session } from '@/lib/auth';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { getStore } from '@/lib/store';
import { buildLedger, isDate, validateEntry } from '@/lib/ledger';
import { dashboardSheetUrl, ceoSheet, almahySheet, isCeoSheet, diffEntries, parseSheetUrl, retainIncompleteRows, rowsToEntries, sheetLink } from '@/lib/sheet';
import { sheetPush, fetchSheetRows, serviceAccountEmail, SheetError, scriptSheetUrl } from '@/lib/google';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Allow for network jitter between three-second dashboard polls.
const SYNC_INTERVAL = 2750;
const sync = globalThis.__pettyCashSync ?? (globalThis.__pettyCashSync = { at: 0, running: null, error: '' });

const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (error, status = 400) => json({ error }, status);
const validOpening = (v) => Number.isSafeInteger(v) && Math.abs(v) <= 1e13;

function dashboardSource(sheet) {
  return process.env.GOOGLE_SHEET_MODE === 'sheet-push' ? ceoSheet : sheet;
}

function present(store, data) {
  const sheet = data.sheet ? {
    url: dashboardSheetUrl(data.sheet),
    fullHistory: Boolean(data.sheet.fullHistory),
    reconciliation: data.sheet.reconciliation,
    monthFirst: Boolean(data.sheet.monthFirst),
    count: data.sheet.count ?? 0,
    skipped: data.sheet.skipped ?? [],
    invalidDates: data.sheet.invalidDates ?? [],
    syncedAt: Math.max(sync.at, data.sheet.syncedAt || 0),
    error: sync.error,
  } : null;
  return { ...data, sheet, storage: store.kind, serviceAccount: serviceAccountEmail(), scriptUrl: scriptSheetUrl() };
}

async function snapshot(store) {
  return present(store, await store.read());
}

function makeEvent(data, action, subject, previous, offset = 0) {
  const { balance } = buildLedger(data.entries, data.opening, data.sheet?.reconciliation, subject.source !== 'sheet');
  const event = { id: randomUUID(), action, at: Date.now() + offset, amount: subject.amount, balance };
  if (subject.kind) {
    Object.assign(event, { kind: subject.kind, description: subject.description, date: subject.date, entryId: subject.id });
  }
  if (subject.source === 'sheet') event.source = 'sheet';
  if (previous != null && previous !== subject.amount) event.previous = previous;
  return event;
}

async function logEvent(store, action, subject, previous) {
  const data = await store.read();
  const event = makeEvent(data, action, subject, previous);
  await store.addEvent(event);
  return { ledger: present(store, { ...data, events: [event, ...data.events].slice(0, 200) }), event };
}

function fullHistoryFor(config) {
  return almahySheet(config) || (process.env.GOOGLE_SHEET_MODE === 'sheet-push' && sheetLink(config) === scriptSheetUrl());
}

async function readSheet(config, incoming) {
  const rows = incoming ?? await fetchSheetRows(config);
  const firstRow = scriptSheetUrl() === sheetLink(config) ? process.env.GOOGLE_SHEET_FIRST_ROW || undefined : undefined;
  const result = rowsToEntries(rows, { monthFirst: config.monthFirst, firstRow, fullHistory: fullHistoryFor(config) });
  if (result.error) throw new SheetError(result.error);

  const digest = createHash('sha1').update(JSON.stringify([result.entries, result.opening, result.reconciliation, result.skipped, result.invalidDates])).digest('hex');
  return { ...result, digest };
}

async function syncSheet(store, config, { initial = false, previewDigest } = {}) {
  const result = await readSheet(config);
  const { digest } = result;
  if (initial && previewDigest !== digest) throw new SheetError('تغيرت بيانات الشيت. أعد المعاينة قبل الربط.');
  const data = await store.read();
  if (!initial && (data.sheet?.id !== config.id || data.sheet.gid !== config.gid)) return;
  const before = data.entries.filter(e => e.source === 'sheet');
  if (!initial && result.skipped.length) result.entries = retainIncompleteRows(result, before);
  if (!result.entries.length && before.length) {
    throw new SheetError('لا توجد عمليات مقروءة في الشيت. تم الاحتفاظ بالعمليات السابقة.');
  }
  if (initial && result.skipped.length) {
    throw new SheetError('تعذر قراءة صفوف الشيت: ' + result.skipped.slice(0, 20).join(', '));
  }
  sync.at = Date.now();
  sync.error = '';
  if (!initial && data.sheet.digest === digest) return;

  const sheet = {
    id: config.id, gid: config.gid, monthFirst: Boolean(config.monthFirst),
    fullHistory: fullHistoryFor(config),
    reconciliation: result.reconciliation,
    digest, count: result.entries.length, skipped: result.skipped.slice(0, 20), syncedAt: sync.at,
    invalidDates: result.invalidDates.slice(0, 20),
  };
  const update = { sheet };
  if (result.opening != null && validOpening(result.opening)) update.opening = result.opening;
  await store.syncSheet(result.entries, update, before);
  if (initial || (sheet.fullHistory && !data.sheet?.fullHistory)) return;

  const next = await store.read();
  const changes = diffEntries(before, result.entries).slice(0, 20);
  for (const [i, c] of changes.entries()) await store.addEvent(makeEvent(next, c.action, c.entry, c.previous, i));
  if (update.opening != null && update.opening !== data.opening) {
    await store.addEvent(makeEvent(next, 'opening', { amount: update.opening, source: 'sheet' }, data.opening, changes.length));
  }
  await store.notifySheetChange?.();
}

function runSync(store, config, options) {
  const task = (sync.running ?? Promise.resolve()).catch(() => {}).then(() => {
    sync.startedAt = Date.now();
    return syncSheet(store, config, options);
  });
  sync.running = task;
  task.finally(() => { if (sync.running === task) sync.running = null; }).catch(() => {});
  return task;
}

async function refreshDashboard(store, sheet) {
  const target = dashboardSource(sheet);
  if (sheetLink(target) === sheetLink(sheet)) return runSync(store, sheet);
  // A prior push may have staged a snapshot before the dashboard switched workbooks.
  const preview = await readSheet(target);
  if (!preview.entries.length || preview.skipped.length) throw new SheetError('Check the CEO ledger rows before switching.');
  return runSync(store, target, { initial: true, previewDigest: preview.digest });
}

async function autoSync(store, sheet) {
  if (!sheet) return false;
  if (sheet.syncedAt > sync.at) {
    sync.at = sheet.syncedAt;
    sync.error = '';
  }
  if (sync.running) { await sync.running.catch(() => {}); return true; }
  // Measure from request start so Google response time doesn't add another poll cycle.
  if (Date.now() - (sync.startedAt ?? sync.at) < SYNC_INTERVAL) return;
  try {
    await refreshDashboard(store, sheet);
  } catch (err) {
    sync.at = Date.now();
    sync.error = err instanceof SheetError ? err.message : 'تعذر تحديث بيانات الشيت.';
    if (!(err instanceof SheetError)) console.error(err);
  }
  return true;
}

function sanitizeBackup(data) {
  if (!data || !Array.isArray(data.entries) || !validOpening(data.opening)) return null;
  const ids = new Set();
  const unique = (id) => {
    const next = typeof id === 'string' && id && !ids.has(id) ? id.slice(0, 64) : randomUUID();
    ids.add(next);
    return next;
  };
  const entries = [];
  for (const raw of data.entries) {
    const { value } = validateEntry(raw, { allowUndated: raw?.source === 'sheet' });
    if (!value) return null;
    entries.push({
      id: unique(raw.id), ...value, createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
      ...(raw.source === 'sheet' ? { source: 'sheet' } : {}),
    });
  }
  ids.clear();
  const events = (Array.isArray(data.events) ? data.events : [])
    .filter((e) => e && Number.isFinite(e.at) && Number.isSafeInteger(e.amount) && Number.isSafeInteger(e.balance))
    .slice(0, 200)
    .map((e) => ({
      id: unique(e.id),
      action: String(e.action || ''),
      at: e.at,
      amount: e.amount,
      balance: e.balance,
      ...(e.kind ? { kind: String(e.kind), description: String(e.description || ''), date: isDate(e.date) ? e.date : '' } : {}),
      ...(e.source === 'sheet' ? { source: 'sheet' } : {}),
      ...(Number.isSafeInteger(e.previous) ? { previous: e.previous } : {}),
    }));
  return { opening: data.opening, startDate: isDate(data.startDate) ? data.startDate : '', entries, events };
}

async function handle(request, context) {
  try {
    const { path } = await context.params;
    const route = path.join('/');
    const method = request.method;
    if (method === 'POST' && route === 'sheet/changed') {
      const secret = process.env.GOOGLE_APPS_SCRIPT_SECRET;
      const supplied = Buffer.from(request.headers.get('x-sheet-secret') || '');
      if (!secret || !scriptSheetUrl() || supplied.length !== Buffer.byteLength(secret)
        || !timingSafeEqual(supplied, Buffer.from(secret))) return fail('Unauthorized', 401);
      const store = await getStore();
      const { sheet } = await store.read();
      if (sheetPush()) {
        if (!store.saveExcelRows) return fail('Supabase required', 503);
        const raw = await request.text();
        if (raw.length > 4000000) return fail('Workbook too large', 413);
        let payload;
        try { payload = JSON.parse(raw); } catch { return fail('Invalid JSON'); }
        const config = parseSheetUrl(scriptSheetUrl());
        const rows = payload?.rows;
        if (payload?.id !== config.id || payload.gid !== config.gid || !Array.isArray(rows)
          || !rows.length || !rows.every(row => Array.isArray(row) && row.every(cell =>
            ['string', 'number', 'boolean'].includes(typeof cell)))) return fail('Invalid workbook or rows');
        const linked = sheet && sheetLink(sheet) === scriptSheetUrl();
        let parsed;
        try {
          parsed = await readSheet(linked ? sheet : config, rows);
          if (!parsed.entries.length || parsed.skipped.length) return fail('Check ledger rows', 422);
        } catch (error) {
          if (error instanceof SheetError) return fail(error.message, 422);
          throw error;
        }
        await store.saveExcelRows(scriptSheetUrl(), rows);
        // Migrate an existing connection only on a validated push from the requested CEO tab.
        if (!linked && sheet && isCeoSheet(config) && process.env.GOOGLE_SHEET_MODE === 'sheet-push') {
          await runSync(store, config, { initial: true, previewDigest: parsed.digest });
          return json({ ok: true, switched: true });
        }
        if (!linked) return json({ ok: true, preview: true });
      }
      if (!sheet || sheetLink(sheet) !== scriptSheetUrl()) return fail('Sheet not linked', 409);
      await runSync(store, sheet);
      return json({ ok: true });
    }
    if (!await session(request.cookies.get(cookieName)?.value)) return fail('يرجى تسجيل الدخول.', 401);

    if (method !== 'GET') {
      const origin = request.headers.get('origin');
      if (origin && new URL(origin).host !== request.headers.get('host')) return fail('طلب غير مسموح.', 403);
    }

    const store = await getStore();
    if (method === 'GET') {
      if (route !== 'ledger') return fail('غير موجود.', 404);
      const current = await store.read();
      const checked = await autoSync(store, current.sheet);
      return json(checked ? await snapshot(store) : present(store, current));
    }

    let body = {};
    if (method !== 'DELETE') {
      const text = await request.text();
      if (text.length > 10 * 1024 * 1024) return fail('الملف كبير جداً.', 413);
      try { body = text ? JSON.parse(text) : {}; } catch { return fail('بيانات غير صالحة.'); }
      if (!body || typeof body !== 'object') return fail('بيانات غير صالحة.');
    }

    const preview = method === 'POST' && route === 'sheet/preview';
    if (preview || (method === 'PUT' && route === 'sheet')) {
      const parsed = parseSheetUrl(body.url);
      if (!parsed) return fail('اكتب رابط Google Sheets صحيح.');
      try {
        const config = { ...parsed, monthFirst: Boolean(body.monthFirst) };
        if (preview) {
          const { entries, opening, skipped, digest } = await readSheet(config);
          const dates = entries.map(e => e.date).filter(Boolean).sort();
          return json({ count: entries.length, first: dates[0], last: dates.at(-1),
            opening, skipped: skipped.slice(0, 20), digest });
        }
        await runSync(store, config, { initial: true, previewDigest: body.digest });
      } catch (err) {
        if (err instanceof SheetError) return fail(err.message);
        throw err;
      }
      return json({ ledger: await snapshot(store) });
    }

    if (method === 'POST' && route === 'sheet/sync') {
      const { sheet } = await store.read();
      if (!sheet) return fail('لا يوجد شيت متصل.');
      try {
        await refreshDashboard(store, sheet);
      } catch (err) {
        if (!(err instanceof SheetError)) throw err;
        sync.at = Date.now();
        sync.error = err.message;
      }
      return json({ ledger: await snapshot(store) });
    }

    if (method === 'DELETE' && route === 'sheet') {
      await sync.running?.catch(() => {});
      const previous = (await store.read()).entries.filter(e => e.source === 'sheet');
      await store.syncSheet([], { sheet: null }, previous);
      sync.at = 0;
      sync.error = '';
      return json({ ledger: await snapshot(store) });
    }

    if (method === 'POST' && (route === 'entries' || route === 'entries/restore')) {
      const { value, error } = validateEntry(body);
      if (error) return fail(error);
      const restoring = route === 'entries/restore';
      const entry = {
        id: restoring && typeof body.id === 'string' && body.id ? body.id.slice(0, 64) : randomUUID(),
        ...value,
        createdAt: restoring && Number.isFinite(body.createdAt) ? body.createdAt : Date.now(),
      };
      if (!(await store.insertEntry(entry))) return fail('العملية موجودة بالفعل.', 409);
      return json({ ...(await logEvent(store, restoring ? 'restore' : 'add', entry)), entry }, restoring ? 200 : 201);
    }

    if (path[0] === 'entries' && path.length === 2) {
      const id = path[1];
      const current = (await store.read()).entries.find((e) => e.id === id);
      if (current?.source === 'sheet') return fail('هذه العملية من Google Sheets. عدّلها داخل الشيت.', 409);
      if (method === 'PUT') {
        const { value, error } = validateEntry(body);
        if (error) return fail(error);
        const before = await store.updateEntry(id, value);
        if (!before) return fail('العملية غير موجودة.', 404);
        const entry = { ...before, ...value };
        return json({ ...(await logEvent(store, 'edit', entry, before.amount)), entry });
      }
      if (method === 'DELETE') {
        const entry = await store.deleteEntry(id);
        if (!entry) return fail('العملية غير موجودة.', 404);
        return json({ ...(await logEvent(store, 'delete', entry)), entry });
      }
    }

    if (method === 'PUT' && route === 'settings') {
      if (!validOpening(body.opening)) return fail('اكتب رقم صحيح.');
      const startDate = body.startDate || '';
      if (startDate && !isDate(startDate)) return fail('تاريخ غير صالح.');
      const previous = await store.setSettings({ opening: body.opening, startDate });
      return json(await logEvent(store, 'opening', { amount: body.opening }, previous));
    }

    if (method === 'POST' && route === 'backup') {
      const data = sanitizeBackup(body);
      if (!data) return fail('ملف النسخة الاحتياطية غير صالح.');
      const { sheet } = await store.read();
      if (!sheet) data.entries = data.entries.map(({ source, ...e }) => e);
      else data.sheet = { ...sheet, digest: '' };
      await store.replaceAll(data);
      sync.at = 0;
      return json({ ledger: await snapshot(store) });
    }

    return fail('غير موجود.', 404);
  } catch (err) {
    console.error(err);
    const database = err?.name?.startsWith('Mongo') || err?.name === 'SupabaseError';
    return fail(database ? 'تعذر الاتصال بقاعدة البيانات.' : 'حدث خطأ أثناء الحفظ.', 500);
  }
}

export { handle as GET, handle as POST, handle as PUT, handle as DELETE };
