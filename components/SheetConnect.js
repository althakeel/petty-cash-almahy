'use client';

import { useLanguage } from './Language';

import { useState } from 'react';
import Icon from './Icon';
import { formatAmount } from '@/lib/ledger';

const TEMPLATE = 'التاريخ,الوصف,مدين (مستلم),دائن (مدفوع),للعلم فقط\n01/12/2026,استلام عهدة,1000,,\n02/12/2026,مصروفات مكتب,,150,\n';

function downloadTemplate(tr) {
  const url = URL.createObjectURL(new Blob(['\uFEFF' + tr(TEMPLATE.trim())], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'google-sheet-template.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function SheetForm({ sheet, scriptUrl, serviceAccount, onPreview, onConnect, onDisconnect, onClose }) {
  const { tr } = useLanguage();
  const [preview, setPreview] = useState(null);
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
    <form noValidate onChange={() => setPreview(null)} onSubmit={(e) => {
      e.preventDefault();
      run(async () => {
        if (!preview || preview.skipped.length) return setPreview(await onPreview({ url, monthFirst }));
        setPreview(null);
        await onConnect({ url, monthFirst, digest: preview.digest });
      });
    }}>
      <div className="modal-head">
        <h2 id="sheetTitle">{tr("ربط Google Sheets")}</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label={tr("إغلاق")}><Icon name="close" /></button>
      </div>
      <ol className="steps">
        {scriptUrl ? <li>{tr("سيتم استيراد البيانات عبر Apps Script دون مشاركة الشيت للعامة.")}</li> : serviceAccount
          ? <li>{tr("شارك الشيت مع")} <b className="num email">{serviceAccount}</b> {tr("بصلاحية عرض.")}</li>
          : <li>{tr("من زر المشاركة في الشيت اختر «أي شخص لديه الرابط» بصلاحية عرض.")}</li>}
        <li>{tr("اجعل الصف الأول عناوين:")} <b>{tr("التاريخ، الوصف، مدين، دائن")}</b>{tr(". ويمكن إضافة عمود")} <b>{tr("للعلم فقط")}</b>.</li>
        {!scriptUrl && <li>{tr("انسخ رابط الصفحة المطلوبة من الشيت والصقه هنا.")}</li>}
      </ol>
      <label className="field">{tr("رابط Google Sheets")}
        <input className="ltr" type="url" inputMode="url" autoComplete="off" placeholder="https://docs.google.com/spreadsheets/d/..."
          disabled={busy} readOnly={Boolean(scriptUrl)} value={url} onChange={(e) => { setUrl(e.target.value); setError(''); }} />
      </label>
      <label className="field">{tr("صيغة التاريخ في الشيت")}
        <select disabled={busy} value={monthFirst ? 'mdy' : 'dmy'} onChange={(e) => setMonthFirst(e.target.value === 'mdy')}>
          <option value="dmy">{tr("يوم/شهر/سنة")}</option>
          <option value="mdy">{tr("شهر/يوم/سنة")}</option>
        </select>
      </label>
      <button type="button" className="small template" onClick={() => downloadTemplate(tr)}><Icon name="download" size={14} /> {tr("تحميل نموذج للشيت")}</button>
      {preview && <div role="status">
        <p>{preview.count ? tr("{} عملية من {} إلى {}", preview.count, preview.first, preview.last) : tr("لا توجد عمليات مقروءة. ستظهر العمليات الجديدة بعد الربط والتحديث.")}</p>
        {preview.opening != null && <p>{tr("سيتم تغيير الرصيد الافتتاحي إلى")} {formatAmount(preview.opening)}</p>}
        {preview.skipped.length > 0 && <p className="warning">{tr("صفوف لم تُقرأ:")} {preview.skipped.join(', ')}</p>}
        {sheet && <p>{tr("سيتم استبدال عمليات الشيت السابقة فقط. ستبقى العمليات اليدوية.")}</p>}
      </div>}
      {error && <p className="warning" role="alert"><Icon name="alert" size={15} />{tr(error)}</p>}
      <div className="actions">
        <button className="primary" type="submit" disabled={busy || !url.trim()}><Icon name="link" /> {busy ? tr("جارٍ التحميل…") : !preview || preview.skipped.length ? tr("معاينة البيانات") : tr("تأكيد الربط")}</button>
        <button type="button" onClick={onClose}>{tr("إلغاء")}</button>
        {sheet && <button type="button" className="danger" disabled={busy} onClick={() => run(onDisconnect)}>{tr("فصل الشيت")}</button>}
      </div>
    </form>
  );
}

export function SheetStatus({ sheet, ready, syncing, onOpen, onSync }) {
  const { tr, en } = useLanguage();
  if (!sheet) {
    return (
      <button type="button" className="side-link gsheet" disabled={!ready} onClick={onOpen}>
        <Icon name="sheet" /> {tr("ربط Google Sheets")}
      </button>
    );
  }
  const time = sheet.syncedAt ? new Date(sheet.syncedAt).toLocaleTimeString(en ? 'en-GB' : 'ar-EG-u-nu-latn', { timeStyle: 'short', hourCycle: 'h23' }) : '';
  const dates = sheet.invalidDates || [];
  const other = sheet.skipped.filter(row => !dates.includes(row));
  return (
    <div className={`sheet-box ${sheet.error ? 'has-error' : ''}`}>
      <div className="sheet-head">
        <span className="live-dot" />
        <b>Google Sheets</b>
        <span className="muted">{sheet.error ? tr("متوقف") : tr("متصل")}</span>
      </div>
      <p className="muted sheet-meta">
        <span dir="auto"><bdi translate="no">{sheet.count}</bdi><span>{tr("عملية", sheet.count)}</span></span>
        {time && <span dir="auto"><span>{tr("آخر تحديث")}</span><time dir="ltr" translate="no">{time}</time></span>}
      </p>
      {sheet.error && <p className="warning"><Icon name="alert" size={14} />{tr(sheet.error)}</p>}
      {dates.length > 0 && (
        <p className="warning"><Icon name="alert" size={14} />{tr("أدخل تاريخاً صحيحاً في الصفوف:")} <bdi>{dates.join(', ')}</bdi></p>
      )}
      {other.length > 0 && (
        <p className="warning"><Icon name="alert" size={14} />{tr("صفوف لم تُقرأ:")} <span className="num">{other.join(', ')}</span></p>
      )}
      <div className="sheet-actions">
        <button type="button" className="small" disabled={syncing} onClick={onSync}><Icon name="refresh" size={14} /><span>{tr("تحديث")}</span></button>
        <a className="button small-link" href={sheet.url} target="_blank" rel="noopener noreferrer">{tr("فتح")}</a>
        <button type="button" className="small" onClick={onOpen}>{tr("إعدادات")}</button>
      </div>
    </div>
  );
}
