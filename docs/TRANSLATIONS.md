# Translations

Vaultline CDN uses [i18next](https://www.i18next.com/) and `react-i18next`. English is the source language; missing translations fall back to English.

## Shipped languages

| Code | Language | Native |
|---|---|---|
| `en` | English | English |
| `de` | German | Deutsch |
| `fr` | French | Français |
| `es` | Spanish | Español |
| `ja` | Japanese | 日本語 |

Setup wizard, status page, login, dashboard, file manager, settings and error messages are localized. The in-app API reference is intentionally English-only.

## How keys work

We use **natural keys**: the English source text is the key.

```tsx
const { t } = useTranslation();
<h1>{t("Files")}</h1>
<p>{t("{{count}} files", { count })}</p>
```

For singular/plural, choose the key in code:

```tsx
t(count === 1 ? "{{count}} file" : "{{count}} files", { count })
```

Translation files live in `frontend/src/locales/{de,fr,es,ja}.json` and map the English key to the translated string:

```json
{
  "Files": "Dateien",
  "{{count}} files": "{{count}} Dateien"
}
```

Rules:

- Keep placeholders exactly as written (`{{count}}`, `{{name}}`, `{{email}}`, …), including spacing.
- Wrap all user-visible strings, including `aria-label`, `title`, `placeholder`, toast messages, empty states and validation errors.
- Do not translate API values (`files:read`), role identifiers, HTTP headers, file names, domains, MIME types or user data.
- Do not use HTML in translations. Split sentences around inline elements into separate keys.
- Use the German UI as terminology reference: `Files = Dateien`, `Storage = Speicher`, `Cache = Cache`, `Origin = Origin`, `Signed URL = signierte URL`, `Cache purge = Cache-Purge`.

## Workflow

1. Wrap new strings with `t("English text")`.
2. Add the key to `de.json`, `fr.json`, `es.json` and `ja.json`.
3. Run the parity check:

```bash
cd frontend
node scripts/check-locales.mjs
```

The check:

- validates every locale file is valid JSON
- compares keys across de/fr/es/ja
- scans the source for literal `t("...")` keys and reports missing translations

It cannot detect dynamically passed keys (for example `t(scope.label)`). Keep those constants translated and covered manually.

## Add a language

1. Add the language entry to `SUPPORTED_LANGUAGES` in `frontend/src/lib/i18n.ts`.
2. Create `frontend/src/locales/<code>.json` and import it in the resources map.
3. Add the code to the `languages` array in `frontend/scripts/check-locales.mjs`.
4. Translate all keys. Run the parity check and the frontend build.
5. Test login, dashboard, file manager, setup wizard and settings in the new language.
6. Add the language to the README language table and open a pull request.

## Extracting keys

To list all literal source keys (for translators):

```bash
cd frontend
node scripts/check-locales.mjs --json > /tmp/vaultline-keys.json
```

## What is intentionally English-only

The in-app API reference is developer documentation and is currently maintained in English. The dashboard, login, setup wizard, status page, settings, errors and operational UI are localized.
