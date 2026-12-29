'use client';

import { useLanguage, LanguageSwitch } from './Language';

import { useState } from 'react';
import Icon from './Icon';

export default function Login() {
  const { tr } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/session', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(form)),
      });
      if (response.ok) return window.location.replace('/');
      setError(response.status === 401 ? "اسم المستخدم أو كلمة المرور غير صحيحة." : "تعذر تسجيل الدخول. تحقق من إعدادات Firebase.");
    } catch {
      setError("تعذر الاتصال بالخادم. حاول مرة أخرى.");
    }
    setBusy(false);
  }

  return (
    <main className="login-screen">
      <section className="login-card">
        <header>
          <LanguageSwitch />
          <span><Icon name="wallet" size={27} /></span>
          <h1>{tr('بيتي كاش د. الماحي')}</h1>
          <p>{tr("دفتر المصروفات والمقبوضات")}</p>
        </header>
        <form method="post" onSubmit={submit}>
          <h2>{tr("تسجيل الدخول")}</h2>
          <label className="field">{tr("اسم المستخدم")}
            <input name="username" className="ltr" autoComplete="username" defaultValue="Admin@almahy" required />
          </label>
          <div className="field">
            <label htmlFor="password">{tr("كلمة المرور")}</label>
            <div className="login-password">
              <input id="password" name="password" className="ltr" autoComplete="current-password" type={visible ? 'text' : 'password'} required />
              <button type="button" aria-controls="password" aria-pressed={visible} onClick={() => setVisible(!visible)}>
                <span key={String(visible)}>{visible ? tr("إخفاء") : tr("إظهار")}</span>
              </button>
            </div>
          </div>
          {error && <p className="warning" role="alert">{tr(error)}</p>}
          <button type="submit" disabled={busy} className="primary"><span key={String(busy)}>{busy ? tr("جارٍ تسجيل الدخول…") : tr("دخول")}</span></button>
        </form>
      </section>
    </main>
  );
}
