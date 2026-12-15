import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isSecretName, listEnvironment, MASK } from "../lib/environment.js";

describe("environment", () => {
	it("masks names that look like secrets", () => {
		for (const name of [
			"DB_MYSQL_PASSWORD",
			"INITIAL_ADMIN_PASSWORD",
			"NPM_PEER_SECRET",
			"DOCKERHUB_TOKEN",
			"API_KEY",
			"db_postgres_password",
			"SOME_PRIVATE_THING",
			"AWS_CREDENTIALS",
		]) {
			assert.equal(isSecretName(name), true, name);
		}
	});

	it("shows ordinary names and secret file paths", () => {
		for (const name of ["LISTEN_IPS", "DISABLE_IPV6", "DB_MYSQL_HOST", "PATH", "DB_MYSQL_PASSWORD__FILE"]) {
			assert.equal(isSecretName(name), false, name);
		}
	});

	it("lists every variable sorted by name", () => {
		assert.deepEqual(
			listEnvironment({ LISTEN_IPS: "10.0.0.1", DB_MYSQL_PASSWORD: "hunter2", A: "", B: undefined }),
			[
				{ name: "A", value: "", masked: false },
				{ name: "B", value: "", masked: false },
				{ name: "DB_MYSQL_PASSWORD", value: MASK, masked: true },
				{ name: "LISTEN_IPS", value: "10.0.0.1", masked: false },
			],
		);
	});
});
