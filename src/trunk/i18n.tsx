import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type AppLocale = 'fr' | 'en';

export const LOCALE_STORAGE_KEY = 'omni_locale_v1';

/** Detect the user's preferred locale from explicit choice, browser language, or fallback to FR. */
export function detectInitialLocale(rawHint?: string | null): AppLocale {
  if (typeof rawHint === 'string' && rawHint.trim()) {
    const normalized = rawHint.trim().toLowerCase();
    if (normalized.startsWith('en')) return 'en';
    if (normalized.startsWith('fr')) return 'fr';
  }
  try {
    if (typeof window !== 'undefined') {
      const stored = window.localStorage?.getItem(LOCALE_STORAGE_KEY);
      if (stored === 'fr' || stored === 'en') return stored;
      const navLangs = Array.isArray(window.navigator?.languages) && window.navigator.languages.length > 0
        ? window.navigator.languages
        : [window.navigator?.language];
      for (const lang of navLangs) {
        if (!lang) continue;
        const lower = lang.toLowerCase();
        if (lower.startsWith('en')) return 'en';
        if (lower.startsWith('fr')) return 'fr';
      }
    }
  } catch {
    // Storage or navigator unavailable: default safely to French.
  }
  return 'fr';
}

export function getStoredOrDetectedLocale(): AppLocale {
  return detectInitialLocale();
}

export function persistLocale(locale: AppLocale): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage?.setItem(LOCALE_STORAGE_KEY, locale);
      document.documentElement.lang = locale;
    }
  } catch {
    // Non-fatal in private browsing or restricted iframes.
  }
}

/**
 * Strip ASCII control characters and angle brackets when sanitizing untrusted display text
 * coming from server responses or external error strings (OWASP defense-in-depth).
 */
export function sanitizePlainText(value: unknown, maxLength = 240): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, maxLength);
}

export function tLocale<T>(locale: AppLocale, pair: { fr: T; en: T }): T {
  return locale === 'en' ? pair.en : pair.fr;
}

type I18nContextValue = {
  locale: AppLocale;
  setLocale: (next: AppLocale) => void;
  t: (fr: string, en: string) => string;
};

const I18nContext = createContext<I18nContextValue>({
  locale: 'fr',
  setLocale: () => {},
  t: (fr) => fr,
});

export function I18nProvider({ children, initialLocale }: { children: ReactNode; initialLocale?: AppLocale }) {
  const [locale, setLocaleState] = useState<AppLocale>(() => initialLocale ?? detectInitialLocale());

  const setLocale = useCallback((next: AppLocale) => {
    setLocaleState(next);
    persistLocale(next);
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
    }
  }, [locale]);

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      setLocale,
      t: (fr, en) => (locale === 'en' ? en : fr),
    }),
    [locale, setLocale],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
