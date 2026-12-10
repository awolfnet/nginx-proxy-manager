/**
 * NPM_LISTEN_IPS: generated configs listen only on the configured addresses when it is set,
 * and on all addresses (as before) when it isn't.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { parseListenAddresses } from "../lib/listen-addresses.js";
import utils from "../lib/utils.js";

const TEMPLATES = new URL("../templates/", import.meta.url);

const render = (name, ctx) =>
	utils.getRenderEngine().parseAndRender(fs.readFileSync(new URL(name, TEMPLATES), "utf8"), ctx);

const listenLines = (text) =>
	text
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.startsWith("listen "));

const host = {
	enabled: true,
	id: 1,
	domain_names: ["example.com"],
	forward_scheme: "http",
	forward_host: "backend",
	forward_port: 80,
	forward_domain_name: "example.org",
	forward_http_code: 301,
	certificate_id: 1,
	certificate: { id: 1, provider: "letsencrypt" },
	locations: "",
	advanced_config: "",
	use_default_location: true,
	ipv6: true,
	incoming_port: 9000,
	tcp_forwarding: true,
	udp_forwarding: true,
	forwarding_host: "backend",
	forwarding_port: 22,
	value: "404",
	meta: {},
};

const ADDRESSES = ["192.0.2.10", "[2001:db8::10]"];

describe("parseListenAddresses", () => {
	it("is empty when unset", () => {
		assert.deepEqual(parseListenAddresses(undefined, true), { addresses: [], invalid: [] });
		assert.deepEqual(parseListenAddresses("", true), { addresses: [], invalid: [] });
	});

	it("accepts commas and whitespace, brackets IPv6 and drops duplicates", () => {
		assert.deepEqual(parseListenAddresses(" 192.0.2.10, 2001:db8::10 192.0.2.10,,192.0.2.11 ", true), {
			addresses: ["192.0.2.10", "[2001:db8::10]", "192.0.2.11"],
			invalid: [],
		});
	});

	it("leaves out IPv6 when IPv6 is disabled", () => {
		assert.deepEqual(parseListenAddresses("192.0.2.10,2001:db8::10", false), {
			addresses: ["192.0.2.10"],
			invalid: [],
		});
	});

	it("rejects anything that is not a plain IP address", () => {
		const { addresses, invalid } = parseListenAddresses(
			"192.0.2.10 192.0.2.300 example.com fe80::1%eth0 192.0.2.1;evil [2001:db8::1] 192.0.2.1:80",
			true,
		);
		assert.deepEqual(addresses, ["192.0.2.10"]);
		assert.deepEqual(invalid, [
			"192.0.2.300",
			"example.com",
			"fe80::1%eth0",
			"192.0.2.1;evil",
			"[2001:db8::1]",
			"192.0.2.1:80",
		]);
	});
});

describe("templates with listen addresses", () => {
	for (const name of ["proxy_host.conf", "redirection_host.conf", "dead_host.conf"]) {
		it(`${name} listens on each address for 80 and 443`, async () => {
			const out = await render(name, { ...host, listen_addresses: ADDRESSES });
			assert.deepEqual(listenLines(out), [
				"listen 192.0.2.10:80;",
				"listen [2001:db8::10]:80;",
				"listen 192.0.2.10:443 ssl;",
				"listen [2001:db8::10]:443 ssl;",
			]);
		});

		it(`${name} without a certificate only listens on 80`, async () => {
			const out = await render(name, {
				...host,
				certificate_id: 0,
				certificate: null,
				listen_addresses: ADDRESSES,
			});
			assert.deepEqual(listenLines(out), ["listen 192.0.2.10:80;", "listen [2001:db8::10]:80;"]);
		});

		it(`${name} listens on all addresses when none are set`, async () => {
			for (const listen_addresses of [undefined, []]) {
				const out = await render(name, { ...host, listen_addresses });
				assert.deepEqual(listenLines(out), [
					"listen 80;",
					"listen [::]:80;",
					"listen 443 ssl;",
					"listen [::]:443 ssl;",
				]);
			}
		});
	}

	it("default.conf", async () => {
		const out = await render("default.conf", { ...host, listen_addresses: ADDRESSES });
		assert.deepEqual(listenLines(out), ["listen 192.0.2.10:80 default;", "listen [2001:db8::10]:80 default;"]);
		const all = await render("default.conf", { ...host, listen_addresses: [] });
		assert.deepEqual(listenLines(all), ["listen 80 default;", "listen [::]:80 default;"]);
	});

	it("letsencrypt-request.conf", async () => {
		const out = await render("letsencrypt-request.conf", { ...host, listen_addresses: ADDRESSES });
		assert.deepEqual(listenLines(out), ["listen 192.0.2.10:80;", "listen [2001:db8::10]:80;"]);
		const all = await render("letsencrypt-request.conf", { ...host, listen_addresses: [] });
		assert.deepEqual(listenLines(all), ["listen 80;", "listen [::]:80;"]);
	});

	it("stream.conf", async () => {
		const out = await render("stream.conf", { ...host, listen_addresses: ADDRESSES });
		assert.deepEqual(listenLines(out), [
			"listen 192.0.2.10:9000 reuseport ssl;",
			"listen [2001:db8::10]:9000 reuseport ssl;",
			"listen 192.0.2.10:9000 udp reuseport;",
			"listen [2001:db8::10]:9000 udp reuseport;",
		]);
		const all = await render("stream.conf", { ...host, listen_addresses: [] });
		assert.deepEqual(listenLines(all), [
			"listen 9000 reuseport ssl;",
			"listen [::]:9000 reuseport ssl;",
			"listen 9000 udp reuseport;",
			"listen [::]:9000 udp reuseport;",
		]);
	});
});
