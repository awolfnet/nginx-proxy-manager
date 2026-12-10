import net from "node:net";

/**
 * Parses the `NPM_LISTEN_IPS` env var: IP addresses separated by commas and/or whitespace.
 *
 * The returned addresses are ready to put in front of ":<port>" in a listen directive, so IPv6
 * addresses are wrapped in square brackets. IPv6 addresses are left out when IPv6 is disabled.
 * Anything that isn't a plain IP address is returned in `invalid` and never reaches a config.
 *
 * @param   {string}  raw
 * @param   {boolean} ipv6Enabled
 * @returns {{addresses: string[], invalid: string[]}}
 */
const parseListenAddresses = (raw, ipv6Enabled) => {
	const addresses = [];
	const invalid = [];

	for (const item of `${raw || ""}`.split(/[\s,]+/)) {
		if (!item.length) {
			continue;
		}
		// nginx does not accept a zone index (fe80::1%eth0) in a listen address
		const version = item.includes("%") ? 0 : net.isIP(item);
		let address = null;
		if (version === 4) {
			address = item;
		} else if (version === 6) {
			address = ipv6Enabled ? `[${item}]` : null;
		} else {
			invalid.push(item);
		}
		if (address && !addresses.includes(address)) {
			addresses.push(address);
		}
	}

	return { addresses, invalid };
};

export { parseListenAddresses };
