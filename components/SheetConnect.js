'use client';

import { useState } from 'react';
import Icon from './Icon';

const TEMPLATE = 'التاريخ,الوصف,مدين (مستلم),دائن (مدفوع),للعلم فقط\n01/12/2026,استلام عهدة,1000,,\n02/12/2026,مصروفات مكتب,,150,\n';

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob(['\uFEFF' + TEMPLATE], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'google-sheet-template.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function SheetForm({ sheet, scriptUrl, serviceAccount, onConnect, onDisconnect, onClose }) {
  const [url, setUrl] = useState(scriptUrl || sheet?.url || '');
  const [monthFirst, setMonthFirst] = useState(Boolean(sheet?.monthFirst));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(fn) {
    setBusy(true);
    setError('');
    try { await fn(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); run(() => onConnect({ url, monthFirst })); }}>
      <div className="modal-head">
        <h2 id="sheetTitle">ربط Google Sheets</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="إغلاق"><Icon name="close" /></button>
      </div>
      <ol className="steps">
        {scriptUrl ? <li>سيتم استيراد البيانات عبر Apps Script دون مشاركة الشيت للعامة.</li> : serviceAccount
          ? <li>شارك الشيت مع <b className="num email">{serviceAccount}</b> بصلاحية عرض.</li>
          : <li>من زر المشاركة في الشيت اختر «أي شخص لديه الرابط» بصلاحية عرض.</li>}
        <li>اجعل الصف الأول عناوين: <b>التاريخ، الوصف، مدين، دائن</b>. ويمكن إضافة عمود <b>للعلم فقط</b>.</li>
        {!scriptUrl && <li>انسخ رابط الصفحة المطلوبة من الشيت والصقه هنا.</li>}
      </ol>
      <label className="field">رابط Google Sheets
        <input className="ltr" type="url" inputMode="url" autoComplete="off" placeholder="https://docs.google.com/spreadsheets/d/..."
          readOnly={Boolean(scriptUrl)} value={url} onChange={(e) => { setUrl(e.target.value); setError(''); }} />
      </label>
      <label className="field">صيغة التاريخ في الشيت
        <select value={monthFirst ? 'mdy' : 'dmy'} onChange={(e) => setMonthFirst(e.target.value === 'mdy')}>
          <option value="dmy">يوم/شهر/سنة</option>
          <option value="mdy">شهر/يوم/سنة</option>
        </select>
      </label>
      <button type="button" className="small template" onClick={downloadTemplate}><Icon name="download" size={14} /> تحميل نموذج للشيت</button>
      {error && <p className="warning" role="alert"><Icon name="alert" size={15} />{error}</p>}
      <div className="actions">
        <button className="primary" type="submit" disabled={busy || !url.trim()}><Icon name="link" /> {busy ? 'جاري الربط…' : sheet ? 'تحديث الربط' : 'ربط'}</button>
        <button type="button" onClick={onClose}>إلغاء</button>
        {sheet && <button type="button" className="danger" disabled={busy} onClick={() => run(onDisconnect)}>فصل الشيت</button>}
      </div>
    </form>
  );
}

export function SheetStatus({ sheet, ready, syncing, onOpen, onSync }) {
  if (!sheet) {
    return (
      <button type="button" className="side-link gsheet" disabled={!ready} onClick={onOpen}>
        <Icon name="sheet" /> ربط Google Sheets
      </button>
    );
  }
  const time = sheet.syncedAt ? new Date(sheet.syncedAt).toLocaleTimeString('ar-EG-u-nu-latn', { timeStyle: 'short' }) : '';
  return (
    <div className={`sheet-box ${sheet.error ? 'has-error' : ''}`}>
      <div className="sheet-head">
        <span className="live-dot" />
        <b>Google Sheets</b>
        <span className="muted">{sheet.error ? 'متوقف' : 'متصل'}</span>
      </div>
      <p className="muted">{sheet.count} عملية{time && ` · آخر تحديث ${time}`}</p>
      {sheet.error && <p className="warning"><Icon name="alert" size={14} />{sheet.error}</p>}
      {sheet.skipped.length > 0 && (
        <p className="warning"><Icon name="alert" size={14} />صفوف لم تُقرأ: <span className="num">{sheet.skipped.join(', ')}</span></p>
      )}
      <div className="sheet-actions">
        <button type="button" className="small" disabled={syncing} onClick={onSync}><Icon name="refresh" size={14} /> تحديث</button>
        <a className="button small-link" href={sheet.url} target="_blank" rel="noopener noreferrer">فتح</a>
        <button type="button" className="small" onClick={onOpen}>إعدادات</button>
      </div>
    </div>
  );
}
