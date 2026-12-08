import assert from 'node:assert/strict';
import test from 'node:test';
import { encodePublicPath, extensionOf, joinPath, normalizeName } from './paths.js';
import { formatBytes } from './paths.js';

test('normalizeName accepts normal names', () => {
  assert.equal(normalizeName('  Logo 2026.PNG '), 'Logo 2026.PNG');
  assert.equal(normalizeName('ordner mit leerzeichen'), 'ordner mit leerzeichen');
});

test('normalizeName rejects traversal and reserved names', () => {
  for (const value of ['..', '.', '../evil', 'a/b', 'a\\b', '_hidden', '.env', 'name:bad', '']) {
    assert.throws(() => normalizeName(value), /Invalid|name/i);
  }
});

test('extensionOf handles dots correctly', () => {
  assert.equal(extensionOf('logo.png'), 'png');
  assert.equal(extensionOf('archive.tar.gz'), 'gz');
  assert.equal(extensionOf('.env'), '');
  assert.equal(extensionOf('README'), '');
});

test('joinPath and URL encoding', () => {
  assert.equal(joinPath(null, 'a.png'), 'a.png');
  assert.equal(joinPath('images/logos', 'a.png'), 'images/logos/a.png');
  assert.equal(encodePublicPath('ordner mit leer/motiv & co.png'), 'ordner%20mit%20leer/motiv%20%26%20co.png');
});

test('formatBytes is human readable', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1024), '1 KB');
  assert.equal(formatBytes(1536), '1,5 KB');
});
