// Smoke test for the `semver` bump (transitive: @blaxel/core -> @hey-api/openapi-ts -> semver,
// overridden to >=7.8.6 in pnpm-workspace.yaml). This repo never imports semver itself, so we
// resolve the exact copy the lockfile gives that consumer chain and exercise its public API.
//
// GHSA-rfgr-cjwv-66j6: ReDoS in range parsing, fixed in semver 7.8.6.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { realpathSync } from 'node:fs';

const root = createRequire(import.meta.url);
const blaxelRequire = createRequire(realpathSync(root.resolve('@blaxel/core')));
let consumerRequire;
try {
  consumerRequire = createRequire(realpathSync(blaxelRequire.resolve('@hey-api/openapi-ts')));
} catch {
  consumerRequire = blaxelRequire;
}
const semver = consumerRequire('semver');
const { version } = consumerRequire('semver/package.json');

test('resolved semver is at or past the patched release', () => {
  assert.ok(semver.gte(version, '7.8.6'), `semver ${version} is below 7.8.6`);
});

test('semver parses and compares versions and ranges', () => {
  assert.equal(semver.satisfies('1.2.3', '^1.0.0'), true);
  assert.equal(semver.satisfies('2.0.0', '^1.0.0'), false);
  assert.equal(semver.validRange('>=1.2.3 <2.0.0 || ^3.1.0'), '>=1.2.3 <2.0.0||>=3.1.0 <4.0.0-0');
  assert.equal(semver.maxSatisfying(['1.0.0', '1.4.2', '2.0.0'], '^1.0.0'), '1.4.2');
});

test('semver range parsing stays fast on a pathological range (GHSA-rfgr-cjwv-66j6)', () => {
  const hostile = '>=' + '1.'.repeat(20000) + 'x ' + '||'.repeat(5000);
  const start = process.hrtime.bigint();
  try {
    semver.validRange(hostile);
  } catch {
    // Rejecting hostile input is fine; hanging is the vulnerability.
  }
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  assert.ok(ms < 2000, `range parsing took ${ms.toFixed(0)} ms`);
});
