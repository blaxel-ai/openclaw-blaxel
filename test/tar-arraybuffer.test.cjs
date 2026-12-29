"use strict";

// Regression test for tar 8.0.0 - 8.1.3 (GHSA-q6pp-gp3x-fc7h): ReadEntry.arrayBuffer() returned the whole zlib output
// buffer or shared Buffer pool behind a small entry, disclosing other process memory. The archive holds one 5-byte file
// next to a larger one; the ArrayBuffer for the small entry must be exactly its own bytes.
const test = require("node:test");
const assert = require("node:assert/strict");
const { existsSync, readdirSync, realpathSync, readFileSync, mkdtempSync, writeFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { createRequire } = require("node:module");
const { join } = require("node:path");
const zlib = require("node:zlib");

function findTarDir() {
	const req = createRequire(__filename);
	for (const base of req.resolve.paths("tar") ?? []) {
		if (existsSync(join(base, "tar", "package.json"))) return join(base, "tar");
		const store = join(base, ".pnpm");
		if (!existsSync(store)) continue;
		const entry = readdirSync(store).filter((name) => name.startsWith("tar@")).sort().pop();
		if (entry) return join(store, entry, "node_modules", "tar");
	}
	return null;
}

const dir = findTarDir();

function archive(tar, files) {
	const blocks = [];
	for (const [path, body] of Object.entries(files)) {
		const data = Buffer.from(body);
		const header = Buffer.alloc(512);
		new tar.Header({ path, type: "File", mode: 0o644, size: data.length, mtime: new Date(0) }).encode(header, 0);
		blocks.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512));
	}
	blocks.push(Buffer.alloc(1024));
	return Buffer.concat(blocks);
}

test("tar is at or past the patched 8.1.4", () => {
	assert.ok(dir, "tar must be present in the lockfile (pulled in by openclaw)");
	const { version } = JSON.parse(readFileSync(join(realpathSync(dir), "package.json"), "utf8"));
	const [maj, min, pat] = version.split(".").map(Number);
	assert.ok(maj > 8 || (maj === 8 && (min > 1 || (min === 1 && pat >= 4))), `tar ${version} is below 8.1.4 (GHSA-q6pp-gp3x-fc7h)`);
});

for (const [label, wrap] of [["plain", (b) => b], ["gzip", (b) => zlib.gzipSync(b)]]) {
	test(`ReadEntry.arrayBuffer() returns only the entry's own bytes (${label} archive)`, async () => {
		const tar = createRequire(join(realpathSync(dir), "package.json"))("tar");
		const raw = archive(tar, { "small.txt": "hello", "large.bin": "x".repeat(4000) });
		const work = mkdtempSync(join(tmpdir(), "tar-ab-"));
		const results = new Map();
		const pending = [];
		try {
			const file = join(work, "a.tar");
			writeFileSync(file, wrap(raw));
			await tar.t({
				file,
				onReadEntry: (entry) => {
					pending.push(entry.arrayBuffer().then((ab) => results.set(entry.path, ab)));
				},
			});
			await Promise.all(pending);
		} finally {
			rmSync(work, { recursive: true, force: true });
		}
		const small = results.get("small.txt");
		assert.ok(small, "small.txt entry was read");
		assert.equal(small.byteLength, 5, "ArrayBuffer must not expose the buffer behind the entry");
		assert.equal(Buffer.from(small).toString(), "hello");
		assert.equal(results.get("large.bin").byteLength, 4000);
	});
}
