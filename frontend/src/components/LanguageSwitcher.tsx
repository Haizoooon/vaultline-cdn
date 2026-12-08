import { Globe2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SUPPORTED_LANGUAGES, setLanguage, type LanguageCode } from '../lib/i18n';

export function LanguageSwitcher({ compact = false }: { compact?: boolean }) {
  const { i18n, t } = useTranslation();
  const current = SUPPORTED_LANGUAGES.find((entry) => entry.code === i18n.language) ?? SUPPORTED_LANGUAGES[0];

  if (compact) {
    return (
      <label className="icon-btn" title={t('Change language')} style={{ cursor: 'pointer' }}>
        <Globe2 />
        <select
          aria-label={t('Change language')}
          value={current.code}
          onChange={(event) => setLanguage(event.target.value as LanguageCode)}
          style={{
            position: 'absolute',
            inset: 0,
            opacity: 0,
            cursor: 'pointer',
            width: '100%',
            height: '100%',
          }}
        >
          {SUPPORTED_LANGUAGES.map((entry) => (
            <option key={entry.code} value={entry.code}>
              {entry.native}
            </option>
          ))}
        </select>
      </label>
    );
  }

  return (
    <label className="language-select">
      <Globe2 size={14} />
      <select
        aria-label={t('Change language')}
        value={current.code}
        onChange={(event) => setLanguage(event.target.value as LanguageCode)}
      >
        {SUPPORTED_LANGUAGES.map((entry) => (
          <option key={entry.code} value={entry.code}>
            {entry.native}
          </option>
        ))}
      </select>
    </label>
  );
}
