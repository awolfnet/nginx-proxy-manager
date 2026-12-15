import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { childPids, emergLinesSince, parentPid, snapshot, waitForReload } from "../lib/nginx-reload.js";

let dir;
let paths;

const addProcess = (pid, ppid, comm = "nginx") => {
	fs.mkdirSync(path.join(paths.procDir, `${pid}`), { recursive: true });
	fs.writeFileSync(path.join(paths.procDir, `${pid}`, "stat"), `${pid} (${comm}) S ${ppid} ${pid} ${pid} 0 -1\n`);
};

const removeProcess = (pid) => {
	fs.rmSync(path.join(paths.procDir, `${pid}`), { recursive: true, force: true });
};

beforeEach(() => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), "nginx-reload-"));
	paths = {
		procDir: path.join(dir, "proc"),
		pidFile: path.join(dir, "nginx.pid"),
		errorLog: path.join(dir, "error.log"),
	};
	fs.mkdirSync(paths.procDir);
	fs.writeFileSync(paths.pidFile, "100\n");
	fs.writeFileSync(paths.errorLog, "2026/12/15 08:00:00 [warn] 100#100: something old\n");
	addProcess(1, 0, "s6-svscan");
	addProcess(100, 1);
	addProcess(101, 100);
	addProcess(102, 100);
	fs.mkdirSync(path.join(paths.procDir, "self"));
});

afterEach(() => {
	fs.rmSync(dir, { recursive: true, force: true });
});

describe("nginx reload check", () => {
	it("reads the parent pid, also when the command name has spaces and parentheses", () => {
		assert.equal(parentPid("101 (nginx) S 100 100 100 0 -1"), 100);
		assert.equal(parentPid("7 (a b) c)) R 3 7 7 0 -1"), 3);
		assert.equal(parentPid("garbage"), null);
	});

	it("lists the master's children", () => {
		assert.deepEqual(childPids(100, paths.procDir).sort(), [101, 102]);
	});

	it("reports success when new workers replace the old ones", async () => {
		const before = snapshot(paths);
		assert.deepEqual(before.children.sort(), [101, 102]);
		addProcess(103, 100);
		addProcess(104, 100);
		removeProcess(101);
		const result = await waitForReload(before, { timeout: 500, interval: 10 });
		assert.deepEqual(result, { ok: true, errors: [] });
	});

	it("reports failure with the [emerg] lines when the workers stay and nginx logs an error", async () => {
		const before = snapshot(paths);
		fs.appendFileSync(
			paths.errorLog,
			"2026/12/15 09:00:00 [notice] 100#100: signal process started\n" +
				"2026/12/15 09:00:00 [emerg] 100#100: bind() to 0.0.0.0:80 failed (98: Address already in use)\n",
		);
		const result = await waitForReload(before, { timeout: 500, interval: 10 });
		assert.equal(result.ok, false);
		assert.deepEqual(result.errors, [
			"2026/12/15 09:00:00 [emerg] 100#100: bind() to 0.0.0.0:80 failed (98: Address already in use)",
		]);
	});

	it("ignores [emerg] lines written before the reload", async () => {
		fs.appendFileSync(paths.errorLog, "2026/12/15 07:00:00 [emerg] 100#100: an old failure\n");
		const before = snapshot(paths);
		const result = await waitForReload(before, { timeout: 50, interval: 10 });
		assert.deepEqual(result, { ok: null, errors: [] });
	});

	it("can't tell when nginx isn't running", async () => {
		fs.rmSync(paths.pidFile);
		const before = snapshot(paths);
		assert.equal(before.master, null);
		assert.deepEqual(await waitForReload(before, { timeout: 50, interval: 10 }), { ok: null, errors: [] });
	});

	it("reads the whole log again after it was truncated", () => {
		const offset = fs.statSync(paths.errorLog).size;
		fs.writeFileSync(paths.errorLog, "[emerg] x\n");
		assert.deepEqual(emergLinesSince(paths.errorLog, offset), ["[emerg] x"]);
	});
});
