// Smoke test for the `axios` bump (transitive: @blaxel/core -> axios, overridden in pnpm-workspace.yaml).
// GHSA-6746-99mh-37fc: a prototype-polluted unsubscribe made fetch signal cleanup throw an uncaught
// exception; fixed in axios 1.21.0. We load the copy @blaxel/core resolves and run a real request through it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';

const root = createRequire(import.meta.url);
const blaxelRequire = createRequire(realpathSync(root.resolve('@blaxel/core')));
const axiosPkg = realpathSync(blaxelRequire.resolve('axios/package.json'));
const { version } = JSON.parse(readFileSync(axiosPkg, 'utf8'));
const axios = createRequire(join(dirname(axiosPkg), 'package.json'))('axios');

test('resolved axios is at or past the patched release', () => {
  const [major, minor] = version.split('.').map(Number);
  assert.ok(major > 1 || (major === 1 && minor >= 21), `axios ${version} is below 1.21.0`);
});

test('axios completes a request and an abort signal cleans up with a polluted prototype (GHSA-6746-99mh-37fc)', async () => {
  const server = http.createServer((req, res) => res.end('ok'));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  try {
    const plain = await axios.get(url);
    assert.equal(plain.data, 'ok');
    Object.prototype.unsubscribe = 'polluted';
    try {
      const controller = new AbortController();
      const res = await axios.get(url, { signal: controller.signal, adapter: 'fetch' });
      assert.equal(res.data, 'ok');
    } finally {
      delete Object.prototype.unsubscribe;
    }
  } finally {
    server.close();
  }
});
