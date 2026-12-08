import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import de from '../locales/de.json';
import fr from '../locales/fr.json';
import es from '../locales/es.json';
import ja from '../locales/ja.json';

export const SUPPORTED_LANGUAGES = [
  { code: 'en', label: 'English', native: 'English' },
  { code: 'de', label: 'German', native: 'Deutsch' },
  { code: 'fr', label: 'French', native: 'Français' },
  { code: 'es', label: 'Spanish', native: 'Español' },
  { code: 'ja', label: 'Japanese', native: '日本語' },
] as const;

export type LanguageCode = (typeof SUPPORTED_LANGUAGES)[number]['code'];

const STORAGE_KEY = 'vaultline-lang';

function normalizeLanguage(value: string | null | undefined): LanguageCode | null {
  if (!value) return null;
  const base = value.toLowerCase().split('-')[0];
  return SUPPORTED_LANGUAGES.some((entry) => entry.code === base) ? (base as LanguageCode) : null;
}

function detectLanguage(): LanguageCode {
  return (
    normalizeLanguage(localStorage.getItem(STORAGE_KEY)) ??
    normalizeLanguage(navigator.language) ??
    'en'
  );
}

void i18n.use(initReactI18next).init({
  resources: {
    en: { translation: {} },
    de: { translation: de },
    fr: { translation: fr },
    es: { translation: es },
    ja: { translation: ja },
  },
  lng: detectLanguage(),
  fallbackLng: 'en',
  supportedLngs: SUPPORTED_LANGUAGES.map((entry) => entry.code),
  interpolation: { escapeValue: false },
  returnEmptyString: false,
  returnNull: false,
});

document.documentElement.lang = i18n.language;

i18n.on('languageChanged', (language) => {
  const normalized = normalizeLanguage(language) ?? 'en';
  localStorage.setItem(STORAGE_KEY, normalized);
  document.documentElement.lang = normalized;
});

export function setLanguage(language: LanguageCode): void {
  void i18n.changeLanguage(language);
}

export function currentLanguage(): LanguageCode {
  return normalizeLanguage(i18n.language) ?? 'en';
}

export default i18n;
