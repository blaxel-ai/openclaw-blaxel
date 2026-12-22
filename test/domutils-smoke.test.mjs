// Smoke test for the `domutils` bump (transitive: linkedom -> htmlparser2 -> domutils, forced to 4.1.2 by the
// `domutils@<4.1.0` override in pnpm-workspace.yaml). This repo never imports domutils itself, so we resolve the
// exact copy the lockfile gives that consumer chain and exercise its public API.
//
// GHSA-67qx-9g9r-35qr: nested feed items multiply media objects in getFeed().
// GHSA-42h4-gpjh-8xhf: removeSubsets() burns CPU on many nodes. Both fixed in domutils 4.1.0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// pnpm keeps htmlparser2 under .pnpm/ with its own dependencies as siblings; read the copy it resolves.
const store = join(process.cwd(), 'node_modules', '.pnpm');
const entry = readdirSync(store).filter((name) => name.startsWith('htmlparser2@')).sort().pop();
assert.ok(entry, 'htmlparser2 is not installed');
const htmlparser2Dir = realpathSync(join(store, entry, 'node_modules', 'htmlparser2'));
const domutilsDir = realpathSync(join(store, entry, 'node_modules', 'domutils'));
const { version } = JSON.parse(readFileSync(join(domutilsDir, 'package.json'), 'utf8'));
const DomUtils = await import(pathToFileURL(join(domutilsDir, 'dist', 'index.js')).href);
const { parseDocument } = await import(pathToFileURL(join(htmlparser2Dir, 'dist', 'esm', 'index.js')).href);

test('resolved domutils is at or past the patched release', () => {
  const [major, minor] = version.split('.').map(Number);
  assert.ok(major > 4 || (major === 4 && minor >= 1), `domutils ${version} is below 4.1.0`);
});

test('domutils queries a parsed document', () => {
  const doc = parseDocument('<div id="a"><p>one</p><p>two</p></div>');
  assert.equal(DomUtils.getElementById('a', doc.children)?.name, 'div');
  assert.equal(DomUtils.getElementsByTagName('p', doc).length, 2);
  assert.equal(DomUtils.textContent(doc), 'onetwo');
});

test('getFeed does not multiply media of nested items (GHSA-67qx-9g9r-35qr)', () => {
  const xml =
    '<rss><channel><title>t</title><item><title>outer</title>' +
    '<item><title>inner</title><media:content url="http://x/a.png"/></item></item></channel></rss>';
  const feed = DomUtils.getFeed(parseDocument(xml, { xmlMode: true }).children);
  assert.ok(feed, 'feed parsed');
  const media = feed.items.flatMap((item) => item.media);
  assert.ok(media.length <= 1, `media objects multiplied: ${media.length}`);
});

test('removeSubsets stays fast on a wide document (GHSA-42h4-gpjh-8xhf)', () => {
  const doc = parseDocument('<ul>' + '<li><b>x</b></li>'.repeat(20000) + '</ul>');
  const nodes = DomUtils.getElementsByTagName('b', doc).concat(DomUtils.getElementsByTagName('li', doc));
  const start = process.hrtime.bigint();
  DomUtils.removeSubsets(nodes);
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  assert.ok(ms < 5000, `removeSubsets took ${ms} ms`);
});
