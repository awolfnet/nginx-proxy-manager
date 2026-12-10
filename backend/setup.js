import fs from "node:fs/promises";
import internalNginx from "./internal/nginx.js";
import { installPlugins } from "./lib/certbot.js";
import utils from "./lib/utils.js";
import { setup as logger } from "./logger.js";
import authModel from "./models/auth.js";
import certificateModel from "./models/certificate.js";
import deadHostModel from "./models/dead_host.js";
import proxyHostModel from "./models/proxy_host.js";
import redirectionHostModel from "./models/redirection_host.js";
import settingModel from "./models/setting.js";
import streamModel from "./models/stream.js";
import userModel from "./models/user.js";
import userPermissionModel from "./models/user_permission.js";

export const isSetup = async () => {
	const row = await userModel.query().select("id").where("is_deleted", 0).first();
	return row?.id > 0;
};

/**
 * Creates a default admin users if one doesn't already exist in the database
 *
 * @returns {Promise}
 */
const setupDefaultUser = async () => {
	const initialAdminEmail = process.env.INITIAL_ADMIN_EMAIL;
	const initialAdminPassword = process.env.INITIAL_ADMIN_PASSWORD;

	// This will only create a new user when there are no active users in the database
	// and the INITIAL_ADMIN_EMAIL and INITIAL_ADMIN_PASSWORD environment variables are set.
	// Otherwise, users should be shown the setup wizard in the frontend.
	// I'm keeping this legacy behavior in case some people are automating deployments.

	if (!initialAdminEmail || !initialAdminPassword) {
		return Promise.resolve();
	}

	const userIsetup = await isSetup();
	if (!userIsetup) {
		// Create a new user and set password
		logger.info(`Creating a new user: ${initialAdminEmail} with password: ${initialAdminPassword}`);

		const data = {
			is_deleted: 0,
			email: initialAdminEmail,
			name: "Administrator",
			nickname: "Admin",
			avatar: "",
			roles: ["admin"],
		};

		const user = await userModel.query().insertAndFetch(data);

		await authModel.query().insert({
			user_id: user.id,
			type: "password",
			secret: initialAdminPassword,
			meta: {},
		});

		await userPermissionModel.query().insert({
			user_id: user.id,
			visibility: "all",
			proxy_hosts: "manage",
			redirection_hosts: "manage",
			dead_hosts: "manage",
			streams: "manage",
			access_lists: "manage",
			certificates: "manage",
		});
		logger.info("Initial admin setup completed");
	}
};

/**
 * Creates default settings if they don't already exist in the database
 *
 * @returns {Promise}
 */
const setupDefaultSettings = async () => {
	const row = await settingModel.query().select("id").where({ id: "default-site" }).first();

	if (!row?.id) {
		await settingModel.query().insert({
			id: "default-site",
			name: "Default Site",
			description: "What to show when Nginx is hit with an unknown Host",
			value: "congratulations",
			meta: {},
		});
		logger.info("Default settings added");
	}
};

/**
 * Installs all Certbot plugins which are required for an installed certificate
 *
 * @returns {Promise}
 */
const setupCertbotPlugins = async () => {
	const certificates = await certificateModel.query().where("is_deleted", 0).andWhere("provider", "letsencrypt");

	if (certificates?.length) {
		const plugins = [];

		certificates.map((certificate) => {
			if (certificate.meta && certificate.meta.dns_challenge === true) {
				if (plugins.indexOf(certificate.meta.dns_provider) === -1) {
					plugins.push(certificate.meta.dns_provider);
				}

				// Deliberately does NOT write the DNS credentials file here any more.
				//
				// It used to, so that a later `certbot renew` would find the path recorded in its
				// renewal config. The effect was that every backend restart rewrote a plaintext
				// DNS provider API token for every DNS-01 certificate, and left it there.
				//
				// internalCertificate now writes that file immediately before it runs certbot and
				// removes it again afterwards, so there is exactly one writer and the credential
				// is on disk only for the length of a certbot run. Recreating the files at boot
				// would put every one of them straight back.
			}
			return true;
		});

		await installPlugins(plugins);

		if (plugins.length) {
			logger.info(`Added Certbot plugins ${plugins.join(", ")}`);
		}
	}
};

/**
 * Starts a timer to call run the logrotation binary every two days
 * @returns {Promise}
 */
const setupLogrotation = () => {
	const intervalTimeout = 1000 * 60 * 60 * 24 * 2; // 2 days

	const runLogrotate = async () => {
		try {
			await utils.exec("logrotate /etc/logrotate.d/nginx-proxy-manager");
			logger.info("Logrotate completed.");
		} catch (e) {
			logger.warn(e);
		}
	};

	logger.info("Logrotate Timer initialized");
	setInterval(runLogrotate, intervalTimeout);
	// And do this now as well
	return runLogrotate();
};

const LISTEN_ADDRESSES_MARKER = "/data/nginx/.listen_addresses";

/**
 * Host configs are only written when a host is saved, so after `NPM_LISTEN_IPS` changes the
 * existing configs would keep listening on the old addresses. Rewrite every live host config
 * (and the default site) once whenever the effective list differs from the last one used.
 *
 * @returns {Promise}
 */
const setupListenAddresses = async () => {
	const current = internalNginx.listenAddresses().join(" ");
	let previous = "";
	try {
		previous = (await fs.readFile(LISTEN_ADDRESSES_MARKER, { encoding: "utf8" })).trim();
	} catch {
		// No marker yet: configs were written listening on all addresses
	}

	if (current === previous) {
		return;
	}

	logger.info(`Listen addresses changed to "${current || "all"}", regenerating host configs`);

	const hostTypes = {
		proxy_host: proxyHostModel,
		redirection_host: redirectionHostModel,
		dead_host: deadHostModel,
		stream: streamModel,
	};

	for (const [hostType, model] of Object.entries(hostTypes)) {
		const rows = await model.query().where("is_deleted", 0).andWhere("enabled", 1);
		for (const row of rows) {
			// Only rewrite configs that are live, hosts that failed the nginx test stay offline
			const filename = internalNginx.getConfigName(hostType, row.id);
			const live = await fs.access(filename).then(
				() => true,
				() => false,
			);
			if (live) {
				try {
					await internalNginx.generateConfig(hostType, row);
				} catch (err) {
					logger.error(`Could not regenerate ${hostType} #${row.id}: ${err.message}`);
				}
			}
		}
	}

	const defaultSite = await settingModel.query().where({ id: "default-site" }).first();
	if (defaultSite) {
		try {
			await internalNginx.generateConfig("default", defaultSite);
		} catch (err) {
			logger.error(`Could not regenerate the default site: ${err.message}`);
		}
	}

	try {
		await internalNginx.reload();
	} catch (err) {
		// nginx may still be starting, it reads the new configs when it does
		logger.warn(`Could not reload nginx after regenerating host configs: ${err.message}`);
	}

	try {
		await fs.writeFile(LISTEN_ADDRESSES_MARKER, current, { encoding: "utf8" });
	} catch (err) {
		logger.warn(`Could not write ${LISTEN_ADDRESSES_MARKER}: ${err.message}`);
	}
};

export default () =>
	setupDefaultUser()
		.then(setupDefaultSettings)
		.then(setupCertbotPlugins)
		.then(setupListenAddresses)
		.then(setupLogrotation);
