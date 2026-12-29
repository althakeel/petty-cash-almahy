export const KINDS = {
  in: 'مدين (مستلم)',
  out: 'دائن (مدفوع)',
  memo: 'للعلم فقط',
};

export const ACTIONS = {
  add: 'عملية جديدة',
  edit: 'تعديل عملية',
  delete: 'حذف عملية',
  restore: 'استرجاع عملية',
  opening: 'تعديل الرصيد الافتتاحي',
};

export function parseAmount(value) {
  const text = String(value ?? '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .replace(/[,٬،\s]/g, '');
  if (!/^-?(\d+(\.\d*)?|\.\d+)$/.test(text)) return NaN;
  const cents = Math.round(Number(text) * 100);
  return Number.isSafeInteger(cents) ? cents : NaN;
}

export function formatAmount(cents) {
  const n = cents === 0 ? 0 : cents / 100;
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function todayISO(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

export function formatDate(iso) {
  return isDate(iso) ? iso.split('-').reverse().join('/') : '';
}

export function monthLabel(month, en = false) {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(en ? 'en-GB' : 'ar-EG-u-nu-latn', { month: 'long', year: 'numeric' });
}

export function normalize(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

export function signed(entry) {
  if (entry.kind === 'in') return entry.amount;
  if (entry.kind === 'out') return -entry.amount;
  return 0;
}

export function validateEntry(input, { allowUndated = false } = {}) {
  const kind = input?.kind;
  const amount = input?.amount;
  const description = typeof input?.description === 'string' ? input.description.trim() : '';
  const date = input?.date;
  if (!Object.hasOwn(KINDS, kind)) return { error: 'اختار نوع العملية.' };
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 1e13) return { error: 'اكتب مبلغ صحيح أكبر من صفر.' };
  if (!description) return { error: 'اكتب وصف العملية.' };
  if (description.length > 400) return { error: 'الوصف طويل جداً.' };
  if (!isDate(date) && !(allowUndated && date === '')) return { error: 'اختار التاريخ.' };
  return { value: { kind, amount, description, date } };
}

export function buildLedger(entries, opening) {
  const sorted = [...entries].sort((a, b) =>
    a.date.localeCompare(b.date) || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  let balance = opening;
  const rows = sorted.map((entry) => {
    balance += signed(entry);
    return { ...entry, balance };
  });
  return { rows, balance };
}

export function periodRange(period, from = '', to = '') {
  if (period === 'all') return ['', '9999-99-99'];
  if (period === 'undated') return ['', ''];
  if (period === 'custom') {
    let start = from || '0000-00-00';
    let end = to || '9999-99-99';
    if (start > end) [start, end] = [end, start];
    return [start, end];
  }
  return [`${period}-01`, `${period}-31`];
}

export function summarize(rows, opening, [start, end]) {
  let startBalance = opening;
  let received = 0;
  let paid = 0;
  const items = [];
  for (const row of rows) {
    const delta = signed(row);
    if (row.date < start) startBalance += delta;
    else if (row.date <= end) {
      items.push(row);
      if (delta > 0) received += delta;
      else paid -= delta;
    }
  }
  return { opening: startBalance, received, paid, closing: startBalance + received - paid, items };
}

export function filterRows(rows, kind, query) {
  const q = normalize(query).trim();
  const numeric = q.replace(/,/g, '');
  const isNumber = /^[\d.]+$/.test(numeric);
  return rows.filter((row) => {
    if (kind && row.kind !== kind) return false;
    if (!q) return true;
    if (normalize(row.description).includes(q)) return true;
    if (!isNumber) return false;
    const plain = String(row.amount / 100);
    const fixed = (row.amount / 100).toFixed(2);
    return plain.startsWith(numeric) || fixed.startsWith(numeric);
  });
}
