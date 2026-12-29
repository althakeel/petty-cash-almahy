'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import { translate } from '@/lib/english';

const Language = createContext(null);

export function LanguageProvider({ initial, children }) {
  const [language, setLanguage] = useState(initial);
  const en = language === 'en';
  useEffect(() => {
    if (document.querySelector('.login-screen')) document.title = translate(en, 'بيتي كاش د. الماحي');
  }, [en]);
  function change(next) {
    document.cookie = `almahy-lang=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
    document.documentElement.lang = next;
    document.documentElement.dir = next === 'en' ? 'ltr' : 'rtl';
    setLanguage(next);
  }
  return <Language.Provider value={{ en, change, tr: translate.bind(null, en) }}>{children}</Language.Provider>;
}

export function useLanguage() {
  return useContext(Language);
}

export function LanguageSwitch() {
  const { en, change } = useLanguage();
  return (
    <div className="language-switch" dir="ltr" translate="no" role="group" aria-label={en ? 'Language' : 'اللغة'}>
      <button type="button" lang="ar" aria-pressed={!en} onClick={() => change('ar')}>العربية</button>
      <button type="button" lang="en" aria-pressed={en} onClick={() => change('en')}>English</button>
    </div>
  );
}
