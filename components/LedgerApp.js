'use client';

import { useLanguage, LanguageSwitch } from './Language';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ACTIONS, KINDS, buildLedger, filterRows, formatAmount, formatDate, monthLabel,
  parseAmount, periodRange, signed, summarize, todayISO, validateEntry,
} from '@/lib/ledger';
import { createWorkbook } from '@/lib/xlsx';
import BalanceChart from './BalanceChart';
import Icon from './Icon';
import { SheetForm, SheetStatus } from './SheetConnect';

const TITLE = 'بيتي كاش د. الماحي';
const SEEN_KEY = 'petty-cash-seen';
const EMPTY = { opening: 0, startDate: '', entries: [], events: [], storage: '' };

const Num = ({ value, className = '' }) => <span className={`num ${className}`}>{formatAmount(value)}</span>;

async function api(method, url, body) {
  let res;
  try {
    res = await fetch(url, {
      method,
      cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('تعذر الاتصال بالخادم. تأكد أن التطبيق يعمل.');
  }
  if (res.status === 401) window.location.replace('/');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'لم يتم الحفظ. حاول مرة أخرى.');
  return data;
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function whatsappLink(e, tr) {
  const lines = [
    tr(TITLE),
    `${tr(ACTIONS[e.action]) || tr("حركة")}${tr(KINDS[e.kind]) ? ' — ' + tr(KINDS[e.kind]) : ''}`,
    tr("المبلغ: {} درهم", formatAmount(e.amount)),
    e.description,
    e.date ? tr("التاريخ: {}", formatDate(e.date)) : '',
    tr("الرصيد بعد العملية: {} درهم", formatAmount(e.balance)),
  ].filter(Boolean);
  return `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`;
}

function WhatsApp({ event }) {
  const { tr } = useLanguage();
  return (
    <a className="button whatsapp" target="_blank" rel="noopener noreferrer" href={whatsappLink(event, tr)}>
      <Icon name="chat" size={16} /> {tr("إرسال واتساب")}
    </a>
  );
}

function EventBody({ event }) {
  const { tr } = useLanguage();
  return (
    <>
      <span className="event-title">{tr(ACTIONS[event.action]) || tr("حركة")}{event.source === 'sheet' && <span className="pill sheet">Google Sheets</span>}</span>
      <span className="event-line">
        {tr(KINDS[event.kind]) && <span className={`pill ${event.kind}`}>{tr(KINDS[event.kind])}</span>}
        <Num value={event.amount} className="strong" />
        {event.previous != null && <small>{tr("كان")} <Num value={event.previous} /></small>}
      </span>
      {event.description && <span className="event-desc">{event.description}</span>}
      <span className="event-after">{tr("الرصيد بعدها")} <Num value={event.balance} /></span>
    </>
  );
}

function Modal({ open, onClose, labelledBy, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    if (open && !dialog.open) {
      dialog.showModal();
      dialog.querySelector('.amount-input, input[type="url"]')?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog ref={ref} aria-labelledby={labelledBy} onClose={() => { if (!ref.current.open) onClose(); }}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      {open && children}
    </dialog>
  );
}

function EntryForm({ entry, data, balance, onSave, onDelete, onClose }) {
  const { tr } = useLanguage();
  const [form, setForm] = useState(() => ({
    kind: entry?.kind || 'out',
    amount: entry ? formatAmount(entry.amount) : '',
    description: entry?.description || '',
    date: entry?.date || todayISO(),
  }));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => { setForm((f) => ({ ...f, [key]: e.target.value })); setError(''); };

  const amount = parseAmount(form.amount);
  const valid = amount > 0;
  const existing = entry && data.entries.find((e) => e.id === entry.id);
  const after = balance - (existing ? signed(existing) : 0) + (valid ? signed({ kind: form.kind, amount }) : 0);
  const duplicate = valid && data.entries.find((e) =>
    e.id !== entry?.id && e.kind === form.kind && e.amount === amount && e.date === form.date);
  const warnings = [];
  if (after < 0) warnings.push(tr("الرصيد هيبقى بالسالب."));
  if (data.startDate && form.date && form.date < data.startDate) {
    warnings.push(tr("التاريخ قبل بداية الدفتر ({})، وممكن تكون العملية محسوبة في رصيد أول المدة.", formatDate(data.startDate)));
  }
  if (duplicate) warnings.push(tr("فيه عملية بنفس المبلغ والتاريخ: {}", duplicate.description));

  async function run(fn) {
    setBusy(true);
    try { await fn(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  function submit(e) {
    e.preventDefault();
    const result = validateEntry({ ...form, amount });
    if (result.error) return setError(result.error);
    const { value } = result;
    if (entry && ['kind', 'amount', 'description', 'date'].every((k) => entry[k] === value[k])) return onClose();
    run(() => onSave(value));
  }

  return (
    <form onSubmit={submit} noValidate>
      <div className="modal-head">
        <h2 id="entryTitle">{entry ? tr("تعديل العملية") : tr("عملية جديدة")}</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label={tr("إغلاق")}><Icon name="close" /></button>
      </div>
      <fieldset className="segmented">
        <legend className="sr-only">{tr("نوع العملية")}</legend>
        {Object.entries(KINDS).map(([kind, label]) => (
          <label key={kind} className={`seg-${kind}`}>
            <input type="radio" name="kind" value={kind} checked={form.kind === kind} onChange={set('kind')} />
            <Icon name={kind} size={18} />
            <span>{tr(label)}</span>
          </label>
        ))}
      </fieldset>
      <label className="field">{tr("المبلغ بالدرهم")}
        <input className="amount-input" inputMode="decimal" autoComplete="off" placeholder="0.00"
          value={form.amount} onChange={set('amount')} />
      </label>
      <label className="field">{tr("الوصف")}
        <input autoComplete="off" maxLength={400} placeholder={tr("من مين / لمين، والسبب")}
          value={form.description} onChange={set('description')} />
      </label>
      <label className="field">{tr("التاريخ")}
        <input type="date" value={form.date} onChange={set('date')} />
      </label>
      <div className="preview">
        <div className="preview-row"><span>{tr("الرصيد الحالي بعد الحفظ")}</span><Num value={after} className={`strong ${after < 0 ? 'negative' : ''}`} /></div>
        {warnings.map((w) => <span key={w} className="warning"><Icon name="alert" size={15} />{w}</span>)}
      </div>
      {error && <p className="warning" role="alert"><Icon name="alert" size={15} />{tr(error)}</p>}
      <div className="actions">
        <button className="primary" type="submit" disabled={busy}><Icon name="check" /> {tr("حفظ")}</button>
        <button type="button" onClick={onClose}>{tr("إلغاء")}</button>
        {entry && <button type="button" className="danger" disabled={busy} onClick={() => run(onDelete)}><Icon name="trash" size={16} /> {tr("حذف")}</button>}
      </div>
    </form>
  );
}

function OpeningForm({ data, onSave, onClose }) {
  const { tr } = useLanguage();
  const [amount, setAmount] = useState(formatAmount(data.opening));
  const [startDate, setStartDate] = useState(data.startDate);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    const opening = parseAmount(amount);
    if (Number.isNaN(opening)) return setError(tr("اكتب رقم صحيح."));
    if (opening === data.opening && startDate === data.startDate) return onClose();
    setBusy(true);
    try { await onSave({ opening, startDate }); } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  return (
    <form onSubmit={submit} noValidate>
      <div className="modal-head">
        <h2 id="openingTitle">{tr("الرصيد الافتتاحي للدفتر")}</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label={tr("إغلاق")}><Icon name="close" /></button>
      </div>
      <label className="field">{tr("الرصيد قبل أول عملية مسجلة")}
        <input className="amount-input" inputMode="decimal" autoComplete="off" value={amount}
          onChange={(e) => { setAmount(e.target.value); setError(''); }} onFocus={(e) => e.target.select()} />
      </label>
      <label className="field">{tr("تاريخ بداية الدفتر (اختياري)")}
        <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
      </label>
      {error && <p className="warning" role="alert"><Icon name="alert" size={15} />{tr(error)}</p>}
      <div className="actions">
        <button className="primary" type="submit" disabled={busy}><Icon name="check" /> {tr("حفظ")}</button>
        <button type="button" onClick={onClose}>{tr("إلغاء")}</button>
      </div>
    </form>
  );
}

export default function LedgerApp({ expires }) {
  const { tr, en } = useLanguage();
  useEffect(() => {
    const reload = () => window.location.replace('/');
    const timer = setTimeout(reload, Math.max(0, expires * 1000 - Date.now()));
    const onStorage = e => { if (e.key === 'almahy-logout') reload(); };
    const onShow = e => { if (e.persisted) reload(); };
    window.addEventListener('storage', onStorage);
    window.addEventListener('pageshow', onShow);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('pageshow', onShow);
    };
  }, [expires]);

  async function logout() {
    try {
      await api('POST', '/api/session', { logout: true });
      try { localStorage.setItem('almahy-logout', String(Date.now())); } finally { window.location.replace('/'); }
    } catch (err) { toast({ message: err.message }); }
  }
  const [data, setData] = useState(EMPTY);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [period, setPeriod] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [kindFilter, setKindFilter] = useState('');
  const [query, setQuery] = useState('');
  const [ascending, setAscending] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [seenAt, setSeenAt] = useState(0);
  const [highlightFrom, setHighlightFrom] = useState(Infinity);
  const [entryModal, setEntryModal] = useState(null);
  const [openingOpen, setOpeningOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [toasts, setToasts] = useState([]);
  const known = useRef(new Set());
  const seq = useRef(0);
  const fileInput = useRef(null);
  const notesRef = useRef(null);

  const dismiss = useCallback((id) => setToasts((list) => list.filter((t) => t.id !== id)), []);
  const toast = useCallback((content) => {
    const id = Math.random().toString(36).slice(2);
    setToasts((list) => [...list.slice(-2), { id, ...content }]);
    setTimeout(() => dismiss(id), 12000);
  }, [dismiss]);

  const refresh = useCallback(async (notify) => {
    const mine = ++seq.current;
    try {
      const next = await api('GET', '/api/ledger');
      if (mine !== seq.current) return;
      const fresh = next.events.filter((e) => !known.current.has(e.id));
      next.events.forEach((e) => known.current.add(e.id));
      setData(next);
      if (!notify && next.sheet) setPeriod('all');
      setReady(true);
      setLoadError('');
      if (notify) fresh.slice(0, 3).reverse().forEach((event) => toast({ event }));
    } catch (err) {
      if (!notify) setLoadError(err.message);
    }
  }, [toast]);

  useEffect(() => {
    setPeriod(todayISO().slice(0, 7));
    setSeenAt(Number(localStorage.getItem(SEEN_KEY)) || 0);
    refresh(false);
  }, [refresh]);

  const sheetLinked = Boolean(data.sheet);
  useEffect(() => {
    if (!ready) return undefined;
    let busy = false;
    let stopped = false;
    let pending = false;
    let disconnect;
    const sync = async () => {
      if (stopped || document.visibilityState !== 'visible') return;
      if (busy) { pending = true; return; }
      busy = true;
      await refresh(true);
      busy = false;
      if (pending) { pending = false; sync(); }
    };
    if (sheetLinked && process.env.NEXT_PUBLIC_LEDGER_REALTIME === 'true' &&
      process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) {
      import('@supabase/supabase-js').then(({ createClient }) => {
        if (stopped) return;
        const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
          { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
        let last = 0;
        const channel = db.channel('ledger-refresh').on('broadcast', { event: 'changed' }, () => {
          // A broadcast is only a hint. All data still comes from the authenticated API.
          if (Date.now() - last < 1000) return;
          last = Date.now();
          sync();
        }).subscribe();
        disconnect = () => db.removeChannel(channel);
      }).catch(() => {});
    }
    const timer = setInterval(() => { if (!busy) sync(); }, sheetLinked ? 3000 : 15000);
    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener('focus', sync);
      document.removeEventListener('visibilitychange', sync);
      disconnect?.();
    };
  }, [ready, sheetLinked, refresh]);

  const mutate = useCallback(async (method, url, body, undo) => {
    const result = await api(method, url, body);
    seq.current++;
    result.ledger.events.forEach((e) => known.current.add(e.id));
    setData(result.ledger);
    if (result.event) toast({ title: tr("تم التسجيل"), event: result.event, action: undo?.(result) });
    return result;
  }, [toast]);

  const [includeManual, setIncludeManual] = useState(false);
  const checkpoint = data.sheet?.reconciliation;
  const manualCount = data.entries.filter(e => e.source !== 'sheet').length;
  const ledger = useMemo(() => buildLedger(data.entries, data.opening, checkpoint, includeManual), [data, checkpoint, includeManual]);
  const range = useMemo(() => periodRange(period || 'all', fromDate, toDate), [period, fromDate, toDate]);
  const summary = useMemo(() => summarize(ledger.rows, data.opening, range), [ledger, data.opening, range]);

  const months = useMemo(() => {
    if (!period) return [];
    const set = new Set(ledger.rows.filter(r => r.date).map((r) => r.date.slice(0, 7)));
    set.add(todayISO().slice(0, 7));
    if (/^\d{4}-\d{2}$/.test(period)) set.add(period);
    return [...set].sort().reverse();
  }, [ledger, period]);

  const filtered = Boolean(kindFilter || query.trim());
  const rows = useMemo(() => filterRows(summary.items, kindFilter, query), [summary, kindFilter, query]);
  const ordered = ascending ? rows : [...rows].reverse();
  const filterTotals = rows.reduce((acc, r) => {
    const d = signed(r);
    if (d > 0) acc.received += d; else acc.paid -= d;
    return acc;
  }, { received: 0, paid: 0 });

  const last = ledger.rows.findLast((r) => r.kind !== 'memo');
  const unread = data.events.filter((e) => e.at > seenAt).length;

  const markSeen = useCallback(() => {
    const latest = data.events[0]?.at || 0;
    if (latest > seenAt) {
      setSeenAt(latest);
      localStorage.setItem(SEEN_KEY, String(latest));
    }
  }, [data.events, seenAt]);

  useEffect(() => { if (notesOpen) markSeen(); }, [notesOpen, markSeen]);
  useEffect(() => { document.title = (unread ? `(${unread}) ` : '') + tr(TITLE); }, [unread, tr]);

  function toggleNotes() {
    if (notesOpen) { setNotesOpen(false); setHighlightFrom(Infinity); return; }
    setHighlightFrom(seenAt);
    setNotesOpen(true);
    requestAnimationFrame(() => notesRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  }

  async function saveEntry(value) {
    const original = entryModal.entry;
    if (original) await mutate('PUT', `/api/entries/${encodeURIComponent(original.id)}`, value);
    else await mutate('POST', '/api/entries', value);
    if (checkpoint) setIncludeManual(true);
    setEntryModal(null);
    if (value.date < range[0] || value.date > range[1]) setPeriod(value.date.slice(0, 7));
  }

  async function deleteEntry() {
    await mutate('DELETE', `/api/entries/${encodeURIComponent(entryModal.entry.id)}`, undefined, ({ entry }) => ({
      label: tr("تراجع عن الحذف"),
      run: () => mutate('POST', '/api/entries/restore', entry).catch((err) => toast({ message: err.message })),
    }));
    setEntryModal(null);
  }

  function exportExcel() {
    const money = (c) => c / 100;
    const sheet = [
      [tr("التاريخ"), tr("الوصف"), tr("مدين (مستلم)"), tr("دائن (مدفوع)"), tr("الرصيد")],
      ['', tr("رصيد أول المدة"), null, null, money(summary.opening)],
      ...summary.items.flatMap((r) => [[
        formatDate(r.date) || tr("بدون تاريخ"),
        r.kind === 'memo' ? tr("{} (للعلم فقط: {})", r.description, formatAmount(r.amount)) : r.description,
        r.kind === 'in' ? money(r.amount) : null,
        r.kind === 'out' ? money(r.amount) : null,
        money(r.balance),
      ], ...(r.adjustmentAfter ? [['', tr("فرق مطابقة المتبقي النقدي"), null, null, money(r.balance + r.adjustmentAfter)]] : [])]),
      ['', tr("الإجمالي ورصيد آخر المدة"), money(summary.received), money(summary.paid), money(summary.closing)],
    ];
    const label = period === 'undated' ? tr("بدون تاريخ") : period === 'all' ? tr("كل الفترة") : period === 'custom' ? tr("فترة مخصصة") : monthLabel(period, en);
    download(createWorkbook(tr("كشف حساب"), sheet, [12, 70, 16, 16, 16], new Set([0, 1, sheet.length - 1])), `${tr(TITLE)} - ${label}.xlsx`);
  }

  async function syncNow() {
    setSyncing(true);
    try {
      const result = await api('POST', '/api/sheet/sync');
      seq.current++;
      const fresh = result.ledger.events.filter((e) => !known.current.has(e.id));
      result.ledger.events.forEach((e) => known.current.add(e.id));
      setData(result.ledger);
      fresh.slice(0, 3).reverse().forEach((event) => toast({ event }));
      if (!fresh.length && !result.ledger.sheet?.error && !result.ledger.sheet?.skipped?.length) toast({ message: tr("البيانات محدثة مع الشيت.") });
    } catch (err) {
      toast({ message: err.message });
    } finally {
      setSyncing(false);
    }
  }

  function backup() {
    const { storage, sheet, serviceAccount, scriptUrl, ...rest } = data;
    download(new Blob([JSON.stringify(rest, null, 2)], { type: 'application/json' }), tr("{} - نسخة احتياطية {}.json", tr(TITLE), todayISO()));
  }

  async function restore(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const content = JSON.parse(await file.text());
      if (!confirm(tr("استعادة النسخة الاحتياطية هتستبدل كل بيانات الدفتر الحالية. متابعة؟"))) return;
      await mutate('POST', '/api/backup', content);
      toast({ message: tr("تمت استعادة النسخة الاحتياطية.") });
    } catch (err) {
      toast({ message: err instanceof SyntaxError ? tr("ملف النسخة الاحتياطية غير صالح.") : err.message });
    }
  }

  const show = (v) => (ready ? formatAmount(v) : '—');
  const stats = [
    { key: 'opening', icon: 'start', label: tr("رصيد أول المدة"), value: summary.opening },
    { key: 'in', icon: 'in', label: tr("+ مدين (مستلم)"), value: summary.received },
    { key: 'out', icon: 'out', label: tr("− دائن (مدفوع)"), value: summary.paid },
    { key: 'closing', icon: 'scale', label: tr("= رصيد آخر المدة"), value: summary.closing },
  ];

  const totalRow = (label, value) => (
    <tr className="total">
      <td className="c-date" />
      <td className="c-desc">{label}</td>
      <td className="c-in" />
      <td className="c-out" />
      <td className="c-bal"><Num value={value} className={value < 0 ? 'negative' : ''} /></td>
      <td className="c-act" />
    </tr>
  );
  const openRow = totalRow(tr("رصيد أول المدة"), summary.opening);
  const closeRow = totalRow(tr("رصيد آخر المدة"), summary.closing);

  let status = '';
  if (loadError) status = tr(loadError);
  else if (!ready) status = tr("جاري تحميل الدفتر…");
  else if (!rows.length) {
    status = filtered ? tr("لا توجد عمليات بهذا الفلتر في الفترة المختارة.")
      : data.entries.length ? tr("لا توجد عمليات في هذه الفترة.")
        : tr("الدفتر جاهز ويبدأ من رصيد أول المدة. اضغط «عملية جديدة» لتسجيل أول حركة.");
  }

  return (
    <>
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="logo"><Icon name="wallet" size={22} /></span>
          <div>
            <h1>{tr(TITLE)}</h1>
            <p>{tr("دفتر المصروفات والمقبوضات")}</p>
          </div>
        </div>

        <div className="side-actions">
          <LanguageSwitch />
          <button type="button" onClick={logout}>{tr("تسجيل الخروج")}</button>
          <button type="button" className="primary" disabled={!ready} onClick={() => setEntryModal({ entry: null })}>
            <Icon name="plus" /> {tr("عملية جديدة")}
          </button>
          <button type="button" className="side-link" onClick={toggleNotes} aria-expanded={notesOpen} aria-controls="notes">
            <Icon name="bell" /> {tr("الإشعارات")}
            {unread > 0 && <span className="badge">{unread > 99 ? '99+' : unread}</span>}
          </button>
          {checkpoint && manualCount > 0 && (
            <label className="muted">
              <input type="checkbox" checked={includeManual} onChange={e => setIncludeManual(e.target.checked)} />
              {en ? ' Include manual transactions' : ' تضمين العمليات اليدوية'} ({manualCount})
            </label>
          )}
          <SheetStatus sheet={data.sheet} ready={ready} syncing={syncing} onOpen={() => setSheetOpen(true)} onSync={syncNow} />
        </div>

        <div className="side-group">
          <h2 className="side-title">{tr("عرض العمليات")}</h2>
          <label className="field">{tr("الفترة")}
            <select value={period} onChange={(e) => setPeriod(e.target.value)}>
              <option value="all">{tr("كل الفترة")}</option>
              {(period === 'undated' || ledger.rows.some(r => !r.date)) && <option value="undated">{tr("بدون تاريخ")}</option>}
              {months.map((m) => <option key={m} value={m}>{monthLabel(m, en)}</option>)}
              <option value="custom">{tr("من تاريخ إلى تاريخ")}</option>
            </select>
          </label>
          {period === 'custom' && (
            <div className="custom-range">
              <label className="field">{tr("من")} <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} /></label>
              <label className="field">{tr("إلى")} <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} /></label>
            </div>
          )}
          <div className="field">
            <span id="kindLabel">{tr("النوع")}</span>
            <div className="kind-tabs" role="group" aria-labelledby="kindLabel">
              {[['', tr("كل العمليات")], ...Object.entries(KINDS)].map(([k, v]) => (
                <button key={k} type="button" className={`kind-tab tab-${k || 'all'}`} aria-pressed={kindFilter === k} onClick={() => setKindFilter(k)}>
                  {k && <Icon name={k} size={14} />}<span dir="auto">{tr(v)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="side-group side-bottom">
          <div className="opening-box">
            <span className="dot opening"><Icon name="wallet" size={16} /></span>
            <div>
              <span className="muted">{data.sheet?.fullHistory ? tr("فرق مطابقة المتبقي النقدي") : tr("رصيد أول المدة للدفتر")}</span>
              <Num value={checkpoint?.amount ?? data.opening} className="strong" />{checkpoint && <small dir="ltr"> (C{checkpoint.row})</small>}
              {data.startDate && <span className="muted">{tr("بتاريخ")} <span className="num">{formatDate(data.startDate)}</span></span>}
            </div>
            <button type="button" className="small" hidden={Boolean(checkpoint)} disabled={!ready || Boolean(checkpoint)} onClick={() => setOpeningOpen(true)}><Icon name="edit" size={14} /> {tr("تعديل")}</button>
          </div>
          <button type="button" className="side-link excel" disabled={!ready} onClick={exportExcel}><Icon name="sheet" size={16} /> {tr("تصدير Excel")}</button>
          <div className="backup-row">
            <button type="button" className="small" disabled={!ready} onClick={backup}><Icon name="download" size={14} /> {tr("نسخة احتياطية")}</button>
            <button type="button" className="small" disabled={!ready} onClick={() => fileInput.current.click()}><Icon name="upload" size={14} /> {tr("استعادة نسخة")}</button>
            <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={restore} />
          </div>
          {data.storage && (
            <span className={`storage ${data.storage}`} title={data.storage === 'local' ? tr("أضف MONGODB_URI في ملف .env.local") : undefined}>
              <Icon name="db" size={14} /> {data.storage === 'supabase' ? tr("متصل بـ Supabase") : data.storage === 'mongodb' ? tr("متصل بـ MongoDB") : tr("تخزين محلي مؤقت")}
            </span>
          )}
        </div>
      </aside>

      <main className="main">
        <section className="bento">
          <div className="balance-main">
            <div className="balance-top">
              <p className="hero-label">{tr("الرصيد الحالي (درهم)")}</p>
              <span className="balance-badge"><Icon name="wallet" size={20} /></span>
            </div>
            <output translate="no" className="big-number num">{show(ledger.balance)}</output>
            <p className="last-entry"><Icon name="calendar" size={15} />
              <span key={last ? 'latest' : 'empty'}>{last ? tr("آخر عملية") : tr("لا توجد عمليات بعد")}</span>
              {last && <span className="num">{formatDate(last.date)}</span>}
            </p>
          </div>
          <div className="stats">
            {stats.map((s) => (
              <div key={s.key} className={`stat stat-${s.key}`}>
                <div className="stat-head">
                  <span className="stat-label">{s.label}</span>
                  <span className="stat-icon"><Icon name={s.icon} /></span>
                </div>
                <b translate="no" className="num">{show(s.value)}</b>
              </div>
            ))}
          </div>
          <BalanceChart summary={summary} />
        </section>

        {notesOpen && (
          <section id="notes" ref={notesRef} className="card notes">
            <div className="card-head">
              <h2><Icon name="bell" /> {tr("الإشعارات")}</h2>
              <button type="button" className="icon-button" onClick={toggleNotes} aria-label={tr("إغلاق الإشعارات")}><Icon name="close" /></button>
            </div>
            {data.events.length ? (
              <ul className="notes-list">
                {data.events.map((e) => (
                  <li key={e.id} className={e.at > highlightFrom ? 'is-new' : ''}>
                    <span className={`dot ${e.kind || 'opening'}`}><Icon name={e.kind || 'wallet'} size={16} /></span>
                    <div className="event">
                      {e.at > highlightFrom && <span className="new-flag">{tr("جديد")}</span>}
                      <EventBody event={e} />
                      <small className="muted">{new Date(e.at).toLocaleString(en ? 'en-GB' : 'ar-EG-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' })}</small>
                    </div>
                    <WhatsApp event={e} />
                  </li>
                ))}
              </ul>
            ) : <p className="muted empty-notes">{tr("لا توجد إشعارات بعد. أي إضافة أو تعديل أو حذف هيظهر هنا.")}</p>}
          </section>
        )}

        <section className="card table-card">
          <div className="card-head table-head">
            <div className="title-row">
              <h2>{tr("كشف الحساب")}</h2>
              {ready && <span className="count">{rows.length} {tr("عملية", rows.length)}</span>}
            </div>
            <div className="table-tools">
              <label className="search-box">
                <span className="sr-only">{tr("بحث بالاسم أو الوصف أو المبلغ")}</span>
                <Icon name="search" size={17} />
                <input type="search" placeholder={tr("بحث بالاسم أو الوصف أو المبلغ")} value={query} onChange={(e) => setQuery(e.target.value)} />
              </label>
              <button type="button" className="sort" onClick={() => setAscending((a) => !a)}><Icon name="sort" size={16} /> {checkpoint ? (ascending ? (en ? 'Sheet order' : 'ترتيب الشيت') : (en ? 'Reverse sheet order' : 'ترتيب الشيت العكسي')) : ascending ? tr("الأقدم أولاً") : tr("الأحدث أولاً")}</button>
            </div>
          </div>
          {filtered && ready && (
            <div className="filter-summary">
              <span>{tr("نتيجة الفلتر:")} <b>{rows.length}</b> {tr("عملية")}</span>
              <span>{tr("مستلم")} <Num value={filterTotals.received} className="in" /></span>
              <span>{tr("مدفوع")} <Num value={filterTotals.paid} className="out" /></span>
              <span>{tr("الصافي")} <Num value={filterTotals.received - filterTotals.paid} className="strong" /></span>
            </div>
          )}
          {ready && (!filtered || rows.length > 0) && (
            <table className="ledger">
              <thead>
                <tr>
                  <th>{tr("التاريخ")}</th><th>{tr("الوصف")}</th><th>{tr("مدين")}</th><th>{tr("دائن")}</th><th>{tr("الرصيد")}</th>
                  <th><span className="sr-only">{tr("إجراءات")}</span></th>
                </tr>
              </thead>
              <tbody>
                {!filtered && (ascending ? openRow : closeRow)}
                {ordered.map((r) => (
                  <tr key={r.id} className={`entry entry-${r.kind}`}>
                    <td className="c-date">{r.date ? <span className="num">{formatDate(r.date)}</span> : tr("بدون تاريخ")}</td>
                    <td className="c-desc">
                      <div className="desc">
                        <span className={`dot ${r.kind}`}><Icon name={r.kind} size={15} /></span>
                        <div>
                          {r.description}
                          {!!r.adjustmentAfter && <span className="memo-tag">{tr("فرق مطابقة المتبقي النقدي")} (C{checkpoint.row}) <Num value={r.adjustmentAfter} /> = <Num value={r.balance + r.adjustmentAfter} /></span>}
                          {r.kind === 'memo' && <span className="memo-tag">{tr("للعلم فقط، لا يؤثر على الرصيد:")} <Num value={r.amount} /></span>}
                        </div>
                      </div>
                    </td>
                    <td className="c-in">{r.kind === 'in' && <Num value={r.amount} className="in amount-chip" />}</td>
                    <td className="c-out">{r.kind === 'out' && <Num value={r.amount} className="out amount-chip" />}</td>
                    <td className="c-bal"><Num value={r.balance} className={r.balance < 0 ? 'negative' : ''} /></td>
                    <td className="c-act">
                      {r.source === 'sheet' ? (
                        <a className="button small-link sheet-tag" href={data.sheet?.url} target="_blank" rel="noopener noreferrer" title={tr("تعديل في Google Sheets")}>
                          <Icon name="sheet" size={14} /> {tr("الشيت")}
                        </a>
                      ) : (
                        <button type="button" className="small" onClick={() => setEntryModal({ entry: data.entries.find((e) => e.id === r.id) })}>
                          <Icon name="edit" size={14} /> {tr("تعديل")}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {!filtered && (ascending ? closeRow : openRow)}
              </tbody>
            </table>
          )}
          {status && (
            <div className="status" role="status">
              <span className="status-icon"><Icon name={loadError ? 'alert' : 'wallet'} size={26} /></span>
              <p key={status}>{status}</p>
              {loadError && <button type="button" onClick={() => refresh(false)}>{tr("إعادة المحاولة")}</button>}
            </div>
          )}
        </section>
      </main>
    </div>

      <Modal open={Boolean(entryModal)} onClose={() => setEntryModal(null)} labelledBy="entryTitle">
        {entryModal && <EntryForm entry={entryModal.entry} data={data} balance={buildLedger(data.entries, data.opening, checkpoint, true).balance}
          onSave={saveEntry} onDelete={deleteEntry} onClose={() => setEntryModal(null)} />}
      </Modal>
      <Modal open={openingOpen} onClose={() => setOpeningOpen(false)} labelledBy="openingTitle">
        <OpeningForm data={data} onClose={() => setOpeningOpen(false)}
          onSave={async (v) => { await mutate('PUT', '/api/settings', v); setOpeningOpen(false); }} />
      </Modal>

      <Modal open={sheetOpen} onClose={() => setSheetOpen(false)} labelledBy="sheetTitle">
        <SheetForm sheet={data.sheet} scriptUrl={data.scriptUrl} serviceAccount={data.serviceAccount} onClose={() => setSheetOpen(false)}
          onPreview={(v) => api('POST', '/api/sheet/preview', v)}
          onConnect={async (v) => {
            const { ledger: next } = await mutate('PUT', '/api/sheet', v);
            setSheetOpen(false);
            setPeriod('all');
            setQuery('');
            setKindFilter('');
            toast({ message: tr("تم ربط الشيت وقراءة {} عملية.", next.sheet.count) });
          }}
          onDisconnect={async () => {
            if (!confirm(tr("فصل الشيت سيزيل عملياته من الدفتر. متابعة؟"))) return;
            await mutate('DELETE', '/api/sheet');
            setSheetOpen(false);
          }} />
      </Modal>

      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.event?.kind || 'opening'}`}>
            <button type="button" className="toast-close" onClick={() => dismiss(t.id)} aria-label={tr("إغلاق")}><Icon name="close" size={16} /></button>
            {t.title && <b className="toast-title"><Icon name="check" size={16} /> {t.title}</b>}
            {t.event ? <div className="event"><EventBody event={t.event} /></div> : <p>{tr(t.message)}</p>}
            {(t.event || t.action) && (
              <div className="toast-actions">
                {t.event && <WhatsApp event={t.event} />}
                {t.action && <button type="button" onClick={() => { dismiss(t.id); t.action.run(); }}><Icon name="undo" size={16} /> {t.action.label}</button>}
              </div>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
