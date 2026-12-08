import assert from 'node:assert/strict';
import test from 'node:test';
import { generateApiKey, parseApiKey, signPath, verifySignedPath } from './tokens.js';

test('signed paths verify and expire', () => {
  const signed = signPath('images/logo.png', 60);
  assert.equal(verifySignedPath('images/logo.png', String(signed.exp), signed.sig), true);
  assert.equal(verifySignedPath('images/other.png', String(signed.exp), signed.sig), false);
  assert.equal(verifySignedPath('images/logo.png', String(Math.floor(Date.now() / 1000) - 1), signed.sig), false);
  assert.equal(verifySignedPath('images/logo.png', undefined, undefined), false);
});

test('API keys have a parseable prefix and hash', () => {
  const key = generateApiKey();
  assert.match(key.plain, /^cdn_[a-f0-9]{12}_/);
  const parsed = parseApiKey(key.plain);
  assert.equal(parsed?.prefix, key.prefix);
  assert.equal(parsed?.hash, key.hash);
  assert.equal(parseApiKey('not-a-key'), null);
});
