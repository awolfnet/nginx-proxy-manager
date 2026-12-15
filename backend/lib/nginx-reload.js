import fs from "node:fs";

/**
 * `nginx -s reload` only sends SIGHUP to the master process and exits 0 straight away. When the
 * master can't apply the new config (for example bind() fails with "Address already in use"),
 * it keeps the old workers running and only writes the reason to its error log, so a saved host
 * looks online but is never served.
 *
 * A reload that worked replaces every child of the master with a new process. These helpers take
 * a snapshot before the signal and look for a new child afterwards, and read what the master
 * logged meanwhile.
 */

const PID_FILE = "/run/nginx/nginx.pid";
const ERROR_LOG = "/data/logs/fallback_error.log";

/**
 * @param   {string} statLine  contents of /proc/<pid>/stat
 * @returns {number|null}      the parent pid
 */
const parentPid = (statLine) => {
	// The command name in field 2 is in parentheses and may contain spaces or ")"
	const end = statLine.lastIndexOf(")");
	if (end === -1) {
		return null;
	}
	const fields = statLine
		.slice(end + 2)
		.trim()
		.split(" ");
	const ppid = Number.parseInt(fields[1], 10);
	return Number.isNaN(ppid) ? null : ppid;
};

/**
 * @param   {number} masterPid
 * @param   {string} procDir
 * @returns {number[]} pids of the master's children
 */
const childPids = (masterPid, procDir = "/proc") => {
	const pids = [];
	let entries = [];
	try {
		entries = fs.readdirSync(procDir);
	} catch {
		return pids;
	}
	for (const entry of entries) {
		if (!/^\d+$/.test(entry)) {
			continue;
		}
		try {
			if (parentPid(fs.readFileSync(`${procDir}/${entry}/stat`, "utf8")) === masterPid) {
				pids.push(Number.parseInt(entry, 10));
			}
		} catch {
			// The process exited while we were looking
		}
	}
	return pids;
};

/**
 * @param   {string} pidFile
 * @returns {number|null}
 */
const masterPid = (pidFile = PID_FILE) => {
	try {
		const pid = Number.parseInt(fs.readFileSync(pidFile, "utf8").trim(), 10);
		return Number.isNaN(pid) ? null : pid;
	} catch {
		return null;
	}
};

/**
 * @param   {string} file
 * @returns {number}
 */
const fileSize = (file) => {
	try {
		return fs.statSync(file).size;
	} catch {
		return 0;
	}
};

/**
 * The [emerg] lines written to the error log after `offset`.
 *
 * @param   {string} file
 * @param   {number} offset
 * @returns {string[]}
 */
const emergLinesSince = (file, offset) => {
	let text = "";
	try {
		const size = fs.statSync(file).size;
		// The log was rotated or truncated: read it from the start
		const start = size < offset ? 0 : offset;
		const fd = fs.openSync(file, "r");
		try {
			const buffer = Buffer.alloc(size - start);
			fs.readSync(fd, buffer, 0, buffer.length, start);
			text = buffer.toString("utf8");
		} finally {
			fs.closeSync(fd);
		}
	} catch {
		return [];
	}
	return text.split("\n").filter((line) => line.includes("[emerg]"));
};

/**
 * Take a snapshot of nginx before sending the reload signal.
 *
 * @param   {Object} [paths]
 * @returns {{master: number|null, children: number[], logOffset: number, paths: Object}}
 */
const snapshot = (paths = {}) => {
	const p = { pidFile: PID_FILE, errorLog: ERROR_LOG, procDir: "/proc", ...paths };
	const master = masterPid(p.pidFile);
	return {
		master,
		children: master ? childPids(master, p.procDir) : [],
		logOffset: fileSize(p.errorLog),
		paths: p,
	};
};

/**
 * Wait for nginx to apply a reload that was signalled after `before` was taken.
 *
 * Resolves with `ok: true` once a new child process shows up, `ok: false` with the [emerg]
 * lines when the master logged a failure and kept its old children, and `ok: null` when it
 * can't tell (nginx isn't running, or nothing changed and nothing was logged in time).
 *
 * @param   {Object} before   from snapshot()
 * @param   {Object} [opts]
 * @param   {number} [opts.timeout]   ms
 * @param   {number} [opts.interval]  ms
 * @returns {Promise<{ok: boolean|null, errors: string[]}>}
 */
const waitForReload = async (before, { timeout = 5000, interval = 100 } = {}) => {
	if (!before.master) {
		return { ok: null, errors: [] };
	}
	const { procDir, errorLog } = before.paths;
	const old = new Set(before.children);
	const deadline = Date.now() + timeout;

	for (;;) {
		const now = childPids(before.master, procDir);
		if (now.some((pid) => !old.has(pid))) {
			return { ok: true, errors: [] };
		}
		const errors = emergLinesSince(errorLog, before.logOffset);
		if (errors.length) {
			return { ok: false, errors };
		}
		if (Date.now() >= deadline) {
			return { ok: null, errors: [] };
		}
		await new Promise((resolve) => setTimeout(resolve, interval));
	}
};

export { childPids, emergLinesSince, masterPid, parentPid, snapshot, waitForReload };
