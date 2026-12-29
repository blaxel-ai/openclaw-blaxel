"use strict";

// Regression test for tar 7.5.5 - 7.5.23 (GHSA-4pf9-5fpx-xmr6): with default options tar.x() created a symlink
// that points outside the extraction directory through an in-archive symlink chain
// (x/y -> .. and l -> x/y/../secret.txt). tar reaches this project through openclaw and @openclaw/fs-safe,
// so it is loaded from the copy pnpm resolved for them. The archive is the advisory's own proof of concept.
const test = require("node:test");
const assert = require("node:assert/strict");
const { existsSync, readdirSync, realpathSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, lstatSync, rmSync } = require("node:fs");
const { createRequire } = require("node:module");
const { join } = require("node:path");
const { tmpdir } = require("node:os");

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

test("tar is resolved and at or past the patched 8.1.4", () => {
	assert.ok(dir, "tar must be present in the lockfile (pulled in by openclaw)");
	const { version } = JSON.parse(readFileSync(join(realpathSync(dir), "package.json"), "utf8"));
	const [maj, min, pat] = version.split(".").map(Number);
	assert.ok(maj > 8 || (maj === 8 && (min > 1 || (min === 1 && pat >= 4))), `tar ${version} is below 8.1.4 (GHSA-4pf9-5fpx-xmr6, GHSA-7c32-79xj-j3jp, GHSA-q6pp-gp3x-fc7h)`);
});

test("extraction does not leave a symlink that resolves outside the extraction directory", async () => {
	const tar = createRequire(join(realpathSync(dir), "package.json"))("tar");
	const work = realpathSync(mkdtempSync(join(tmpdir(), "tar-chain-")));
	try {
		const cwd = join(work, "extract");
		mkdirSync(cwd);
		const secret = join(work, "secret.txt");
		writeFileSync(secret, "ORIGINAL\n");
		const entries = [
			{ path: "x/", type: "Directory" },
			{ path: "x/y", type: "SymbolicLink", linkpath: ".." },
			{ path: "l", type: "SymbolicLink", linkpath: "x/y/../secret.txt" },
		];
		const blocks = entries.map((e) => {
			const block = Buffer.alloc(512);
			new tar.Header({ ...e, mode: 0o755, size: 0, mtime: new Date(0) }).encode(block, 0);
			return block;
		});
		const file = join(work, "poc.tar");
		writeFileSync(file, Buffer.concat([...blocks, Buffer.alloc(1024)]));

		await tar.x({ cwd, file, onwarn: () => {} });

		const link = join(cwd, "l");
		let present = false;
		try { lstatSync(link); present = true; } catch { /* rejected or skipped entry: safe */ }
		if (present) {
			let real = null;
			try { real = realpathSync(link); } catch { /* dangling: points nowhere reachable */ }
			if (real !== null) assert.ok(real.startsWith(cwd + "/"), `symlink l resolves to ${real}, outside ${cwd}`);
		}
		assert.equal(readFileSync(secret, "utf8"), "ORIGINAL\n");
	} finally {
		rmSync(work, { recursive: true, force: true });
	}
});
