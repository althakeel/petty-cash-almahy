import { isDate, normalize, parseAmount, signed } from './ledger.js';

export function parseSheetUrl(input) {
  const text = String(input ?? '').trim();
  if (/^[\w-]{20,}$/.test(text)) return { id: text, gid: '' };
  let url;
  try { url = new URL(text); } catch { return null; }
  if (url.hostname !== 'docs.google.com') return null;
  const match = url.pathname.match(/^\/spreadsheets\/d\/([\w-]{20,})/);
  if (!match) return null;
  const gid = url.searchParams.get('gid') || new URLSearchParams(url.hash.slice(1)).get('gid') || '';
  return { id: match[1], gid: /^\d+$/.test(gid) ? gid : '' };
}

export function sheetLink({ id, gid }) {
  return `https://docs.google.com/spreadsheets/d/${id}/edit${gid ? `#gid=${gid}` : ''}`;
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const ALIASES = {
  date: ['التاريخ', 'تاريخ', 'date', 'day', 'اليوم'],
  description: ['الوصف', 'وصف', 'البيان', 'بيان', 'التفاصيل', 'تفاصيل', 'الاسم', 'اسم', 'description', 'details', 'detail', 'name', 'particulars', 'notes', 'ملاحظات', 'البيان/الوصف'],
  in: ['مدين', 'مستلم', 'المستلم', 'وارد', 'الوارد', 'مقبوضات', 'المقبوضات', 'ايراد', 'debit', 'received', 'income', 'in', 'deposit', 'cash in'],
  out: ['دائن', 'مدفوع', 'المدفوع', 'صادر', 'الصادر', 'مصروفات', 'المصروفات', 'مصروف', 'منصرف', 'المنصرف', 'credit', 'paid', 'expense', 'expenses', 'out', 'withdrawal', 'cash out'],
  memo: ['للعلم', 'للعلم فقط', 'memo', 'note only'],
  amount: ['المبلغ', 'مبلغ', 'القيمه', 'قيمه', 'amount', 'value'],
  kind: ['النوع', 'نوع', 'نوع العمليه', 'type', 'kind', 'category'],
  balance: ['الرصيد', 'رصيد', 'balance'],
};

const clean = (s) => normalize(s).replace(/[()\[\]:\-_/]+/g, ' ').replace(/\s+/g, ' ').trim();

function matchColumn(header) {
  const h = clean(header);
  if (!h) return null;
  for (const [key, names] of Object.entries(ALIASES)) {
    if (names.some((n) => h === clean(n))) return key;
  }
  for (const [key, names] of Object.entries(ALIASES)) {
    if (names.some((n) => clean(n).length > 3 && h.split(' ').includes(clean(n)))) return key;
  }
  return null;
}

function findHeader(rows) {
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const cols = {};
    rows[i].forEach((cell, c) => {
      const key = matchColumn(cell);
      if (key && cols[key] == null) cols[key] = c;
    });
    const hasAmount = cols.in != null || cols.out != null || cols.amount != null;
    if (cols.date != null && hasAmount) return { index: i, cols };
  }
  return null;
}

function latinDigits(s) {
  return String(s ?? '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

const pad = (n) => String(n).padStart(2, '0');

export function parseSheetDate(value, monthFirst = false) {
  const text = latinDigits(value).trim();
  if (!text) return '';
  let m = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) {
    const iso = `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
    return isDate(iso) ? iso : '';
  }
  m = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?:\D|$)/);
  if (m) {
    let [a, b] = [Number(m[1]), Number(m[2])];
    const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    let day = monthFirst ? b : a;
    let month = monthFirst ? a : b;
    if (month > 12 && day <= 12) [day, month] = [month, day];
    const iso = `${year}-${pad(month)}-${pad(day)}`;
    return isDate(iso) ? iso : '';
  }
  if (/^\d{5}(\.\d+)?$/.test(text)) {
    const serial = Math.floor(Number(text));
    if (serial > 20000 && serial < 80000) return new Date(Date.UTC(1899, 11, 30) + serial * 86400000).toISOString().slice(0, 10);
    return '';
  }
  if (/[a-z]/i.test(text)) {
    const d = new Date(text);
    if (!Number.isNaN(d.getTime())) return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  return '';
}

export function parseSheetAmount(value) {
  let text = latinDigits(value).trim();
  if (!text || /^[-–—]+$/.test(text)) return 0;
  let negative = false;
  if (/^\(.*\)$/.test(text)) { negative = true; text = text.slice(1, -1); }
  text = text.replace(/aed|dhs?|درهم|د\.إ|د\.ا|\$/gi, '').replace(/^\+/, '').trim();
  const cents = parseAmount(text);
  if (Number.isNaN(cents)) return NaN;
  return negative ? -Math.abs(cents) : cents;
}

function parseKind(value) {
  const v = clean(value);
  if (!v) return '';
  if (/للعلم|memo|note/.test(v)) return 'memo';
  if (/مدين|مستلم|وارد|قبض|مقبوض|ايراد|debit|receiv|income|^in$|deposit|دخل/.test(v)) return 'in';
  if (/دائن|مدفوع|صادر|صرف|مصروف|منصرف|دفع|credit|paid|pay|expense|^out$|withdraw/.test(v)) return 'out';
  return '';
}

const isOpening = (d) => /رصيد اول المده|رصيد افتتاحي|الرصيد الافتتاحي|رصيد بدايه|opening balance|^opening$/.test(clean(d));
const isTotal = (d) => /^(الاجمالي|اجمالي|المجموع|مجموع|total|رصيد اخر المده|closing balance)/.test(clean(d));

function hash(text) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 2246822519);
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}

export const ceoSheet = Object.freeze({ id: '1udb7tTOl1RUldVq_70dpCdiWW3LbhF-DJ8p9C8rPfFk', gid: '1870433797' });

export function dashboardSheetUrl(sheet) {
  if (process.env.GOOGLE_SHEET_MODE === 'sheet-push') {
    return `https://docs.google.com/spreadsheets/d/${ceoSheet.id}/edit?gid=${ceoSheet.gid}#gid=${ceoSheet.gid}`;
  }
  return sheetLink(sheet);
}

export function isCeoSheet(sheet) {
  return sheet?.id === ceoSheet.id && String(sheet.gid) === ceoSheet.gid;
}

export function almahySheet(sheet) {
  if (isCeoSheet(sheet)) return true;
  return ['17b11uxEU_RRSr01oUdgq3HinADtQ3BtjfS-lQT2kZ-8', '1MAblXDBm7z17u5E1hVdAMSA4mhAFU8ws'].includes(sheet?.id) && String(sheet.gid) === '1870433797';
}

export function rowsToEntries(rows, { monthFirst = false, firstRow, fullHistory = false } = {}) {
  const header = findHeader(rows);
  if (!header) return { error: 'لم أجد أعمدة التاريخ والمبلغ في الشيت. تأكد من وجود عناوين مثل: التاريخ، الوصف، مدين، دائن.' };
  const { index, cols } = header;
  const entries = [];
  const skipped = [];
  const invalidDates = [];
  const seen = new Map();
  let opening = null;
  let reconciliation;
  let start = index + 1;
  // The bank deposit block ends in a subtotal (spelled اجماالي in the original).
  // Its receipts are informational and are excluded from the cash checkpoint.
  const label = r => clean(rows[r]?.[cols.description] ?? '').replace(/^اجما+لي/, 'اجمالي');
  let bankStart = -1;
  let bankEnd = -1;
  let checkpoint = -1;
  if (fullHistory) {
    checkpoint = rows.findIndex((_, r) => label(r) === 'المتبقي النقدي');
    bankEnd = rows.findIndex((_, r) => /^اجمالي الايداعات/.test(label(r)));
    bankStart = bankEnd;
    while (bankStart > start && label(bankStart - 1) !== 'الرصيد') bankStart--;
    if (bankEnd <= start || bankEnd >= checkpoint || label(bankStart - 1) !== 'الرصيد' ||
        typeof rows[checkpoint]?.[cols.balance] !== 'number') {
      return { error: 'راجع إجمالي الإيداعات والمتبقي النقدي في الشيت.' };
    }
  } else if (firstRow != null) {
    start = Number(firstRow) - 1;
    const balance = rows[start - 1]?.[cols.balance];
    if (!Number.isInteger(start) || start <= index + 1 || start >= rows.length ||
        typeof balance !== 'number' || !Number.isFinite(balance)) {
      return { error: 'تحقق من صف البداية والرصيد الرقمي في الصف السابق.' };
    }
    opening = Math.round(balance * 100);
  }

  for (let r = start; r < rows.length; r++) {
    const row = rows[r];
    const get = (key) => (cols[key] == null ? '' : String(row[cols[key]] ?? '').trim());
    if (!row.some((c) => String(c ?? '').trim())) continue;
    const description = get('description').slice(0, 400);
    if (fullHistory && r === checkpoint) {
      opening ??= 0;
      const amount = Math.round(row[cols.balance] * 100) - entries.reduce((sum, e) => sum + signed(e), opening);
      reconciliation = { row: r + 1, amount };
      if (!Number.isSafeInteger(amount) || Math.abs(amount) > 1e13) return { error: 'راجع إجمالي الإيداعات والمتبقي النقدي في الشيت.' };
      continue;
    }
    if (fullHistory && (r === bankEnd || isTotal(label(r)))) continue;

    if (isOpening(description)) {
      const value = [get('balance'), get('in'), get('amount')].map(parseSheetAmount).find((v) => v && !Number.isNaN(v));
      opening = value ?? 0;
      continue;
    }
    if (isTotal(description)) continue;

    const amounts = [];
    const inAmt = parseSheetAmount(get('in'));
    const outAmt = parseSheetAmount(get('out'));
    const memoAmt = parseSheetAmount(get('memo'));
    if ([inAmt, outAmt, memoAmt].some(Number.isNaN)) { skipped.push(r + 1); continue; }
    if (inAmt) amounts.push([r >= bankStart && r < bankEnd ? 'memo' : 'in', Math.abs(inAmt)]);
    if (outAmt) amounts.push(['out', Math.abs(outAmt)]);
    if (memoAmt) amounts.push(['memo', Math.abs(memoAmt)]);
    if (!amounts.length && cols.amount != null) {
      const amt = parseSheetAmount(get('amount'));
      if (Number.isNaN(amt)) { skipped.push(r + 1); continue; }
      if (amt) {
        const kind = parseKind(get('kind')) || (amt < 0 ? 'out' : cols.kind != null ? '' : 'in');
        if (!kind) { skipped.push(r + 1); continue; }
        amounts.push([kind, Math.abs(amt)]);
      }
    }
    if (!amounts.length) {
      if (get('date') && description) skipped.push(r + 1);
      continue;
    }

    const date = parseSheetDate(get('date'), monthFirst);
    if (!date && (!fullHistory || get('date'))) { invalidDates.push(r + 1); skipped.push(r + 1); continue; }
    if (amounts.some(([, a]) => a > 1e13)) { skipped.push(r + 1); continue; }

    for (const [kind, amount] of amounts) {
      const desc = description || 'بدون وصف';
      const key = `${date}|${kind}|${amount}|${desc}`;
      const n = (seen.get(key) || 0) + 1;
      seen.set(key, n);
      entries.push({ id: `gs-${hash(key)}-${n}`, kind, amount, description: desc, date, createdAt: r, source: 'sheet' });
    }
  }
  if (fullHistory && skipped.some(n => n <= checkpoint)) return { error: 'راجع إجمالي الإيداعات والمتبقي النقدي في الشيت.' };
  return { entries, skipped, invalidDates, opening, reconciliation };
}

// Sheet positions are zero-based in createdAt and one-based in user-facing errors.
export function retainIncompleteRows(result, previous) {
  const skipped = new Set(result.skipped);
  const ids = new Set(result.entries.map(e => e.id));
  return result.entries.concat(previous.filter(e =>
    e.source === 'sheet' && skipped.has(e.createdAt + 1) && !ids.has(e.id)));
}

export function diffEntries(before, after) {
  const oldMap = new Map(before.map((e) => [e.id, e]));
  const newMap = new Map(after.map((e) => [e.id, e]));
  const added = after.filter((e) => !oldMap.has(e.id));
  const removed = before.filter((e) => !newMap.has(e.id));
  const changes = [];
  const usedRemoved = new Set();
  for (const entry of added) {
    const prev = removed.find((p) => p.createdAt === entry.createdAt && !usedRemoved.has(p.id));
    if (prev) {
      usedRemoved.add(prev.id);
      changes.push({ action: 'edit', entry, previous: prev.amount });
    } else changes.push({ action: 'add', entry });
  }
  for (const entry of removed) if (!usedRemoved.has(entry.id)) changes.push({ action: 'delete', entry });
  return changes;
}
