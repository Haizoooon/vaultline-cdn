#!/usr/bin/env node
/**
 * Extracts literal i18n keys from frontend source and checks translation parity.
 * Usage: node scripts/check-locales.mjs [--json]
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = join(root, 'src');
const localesDir = join(root, 'src', 'locales');
const languages = ['de', 'fr', 'es', 'ja'];

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const info = statSync(full);
    if (info.isDirectory()) files.push(...walk(full));
    else if (/\.(ts|tsx)$/.test(entry)) files.push(full);
  }
  return files;
}

function stringValues(node, output) {
  if (!node) return;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    output.add(node.text);
    return;
  }
  if (ts.isConditionalExpression(node)) {
    stringValues(node.whenTrue, output);
    stringValues(node.whenFalse, output);
    return;
  }
  if (ts.isParenthesizedExpression(node)) stringValues(node.expression, output);
}


const dynamicKeys = [
  'Vaultline CDN', 'Origin Console', 'Overview', 'Files', 'API keys', 'Activity', 'Users', 'Settings', 'API documentation', 'Setup',
  'Management', 'Administration', 'Developers', 'Origin operational', 'Origin unreachable', 'Source code', 'Close menu', 'Open menu',
  'Light theme', 'Dark theme', 'Switch theme', 'Signed in {{time}}', 'Change password', 'Sign out', 'Administrator', 'Editor', 'Viewer',
  'Change language', 'Status page', 'Images', 'Videos', 'Audio', 'Documents', 'Archives', 'Fonts', 'Other',
  'Newest first', 'Oldest first', 'Name A–Z', 'Name Z–A', 'Largest first', 'Smallest first',
  'General', 'Storage & Uploads', 'CDN & Cache', 'API & Limits', 'Security', 'System & TLS',
  'Read files', 'Write files', 'Delete files', 'Manage folders', 'Read statistics',
  'Retrieve metadata, downloads and private files', 'Upload, rename, move and change settings', 'Permanently remove files',
  'Create, move and delete folders', 'Retrieve traffic and access data', 'Manage users, settings and all API keys',
  'Full access including users, settings and all API keys', 'Manage files and folders, read statistics', 'Read and download only',
  'All actions', 'Folders', 'Sign-ins', 'Signed in', 'Failed sign-in', 'Signed out', 'Password changed', 'File uploaded', 'File updated',
  'File deleted', 'Cache purge', 'Folder created', 'Folder updated', 'Folder deleted', 'API key created', 'API key updated',
  'API key revoked', 'User created', 'User updated', 'User deleted', 'Settings updated', 'Admin initialized',
  'No permission', 'This page is reserved for administrators.', 'Page not found', 'The requested route does not exist.', 'Loading Vaultline …',
  'You are not signed in.', 'Email or password is incorrect.', 'You do not have permission for this action.', 'Not found.', 'A file or folder with this name already exists.',
  'Please check your input.', 'The name is invalid.', 'The path is invalid.', 'The file is too large.', 'The storage quota is exhausted.',
  'Too many requests. Please try again later.', 'Internal server error. Please check the logs.', 'Network error during upload.',
  'Upload cancelled.', 'Upload failed.', 'The server does not have enough free storage.', 'This account is disabled.',
  'The request failed. Please try again.', 'Invalid server response.', 'The last active administrator cannot be deleted or demoted.', 'You cannot delete your own account.', 'You cannot deactivate your own account.', 'No changes were provided.', 'These scopes are not allowed for your role.', 'The current password is incorrect.', 'The file is missing from storage.', 'The update failed.', 'The file could not be saved.', 'The settings are invalid.', 'Invalid server response.',
];

function collectKeys() {
  const keys = new Set();
  for (const file of walk(srcDir)) {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (node) => {
      if (ts.isCallExpression(node)) {
        let name = null;
        if (ts.isIdentifier(node.expression)) name = node.expression.text;
        else if (ts.isPropertyAccessExpression(node.expression)) name = node.expression.name.text;
        if (name === 't' && node.arguments.length > 0) {
          stringValues(node.arguments[0], keys);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  for (const key of dynamicKeys) keys.add(key);
  return [...keys].sort();
}

function loadLocale(language) {
  const file = join(localesDir, `${language}.json`);
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    console.error(`✖ ${relative(process.cwd(), file)} is not valid JSON: ${error.message}`);
    process.exitCode = 1;
    return {};
  }
}

const sourceKeys = collectKeys();
const locales = Object.fromEntries(languages.map((language) => [language, loadLocale(language)]));

if (process.argv.includes('--json')) {
  process.stdout.write(JSON.stringify(sourceKeys, null, 2));
  process.exit(process.exitCode ?? 0);
}

const allLocaleKeys = new Set(Object.values(locales).flatMap((locale) => Object.keys(locale)));
const result = [];
for (const language of languages) {
  const keys = Object.keys(locales[language]);
  const missingFromSource = sourceKeys.filter((key) => !(key in locales[language]));
  const missingFromLocaleSet = [...allLocaleKeys].filter((key) => !(key in locales[language]));
  result.push({ language, count: keys.length, missingFromSource, missingFromLocaleSet });
}

const expected = Math.max(...result.map((entry) => entry.count));
let failed = false;
console.log(`Source keys:  ${sourceKeys.length}`);
console.log(`Locale keys:  ${expected} (target parity)\n`);
for (const entry of result) {
  const okay = entry.missingFromSource.length === 0 && entry.missingFromLocaleSet.length === 0;
  console.log(`${okay ? '✔' : '✖'} ${entry.language}: ${entry.count} keys`);
  if (entry.missingFromSource.length) {
    failed = true;
    console.log(`  missing (${entry.missingFromSource.length}): ${entry.missingFromSource.slice(0, 12).join(' | ')}${entry.missingFromSource.length > 12 ? ' …' : ''}`);
  }
  if (entry.missingFromLocaleSet.length) {
    failed = true;
    console.log(`  out of sync (${entry.missingFromLocaleSet.length}): ${entry.missingFromLocaleSet.slice(0, 12).join(' | ')}${entry.missingFromLocaleSet.length > 12 ? ' …' : ''}`);
  }
}

if (failed) {
  console.error('\nTranslation check failed. Add the missing keys to every locale.');
  process.exitCode = 1;
} else {
  console.log('\nAll translation files are in sync.');
}
