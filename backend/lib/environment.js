/**
 * The container's environment as shown in Settings > Environment.
 *
 * Values of variables whose name looks like a secret are masked. Keep this rule in step with
 * docker/rootfs/etc/s6-overlay/s6-rc.d/prepare/95-environment.sh, which prints the same list
 * to the container log on startup. `*__FILE` variables hold a path to a Docker secret, not the
 * secret itself, so they are shown as they are.
 */
const SECRET_NAME = /(PASS|SECRET|TOKEN|KEY|PRIVATE|CREDENTIAL)/i;
const MASK = "******";

const isSecretName = (name) => !name.endsWith("__FILE") && SECRET_NAME.test(name);

/**
 * @param   {Object} env
 * @returns {Array<{name: string, value: string, masked: boolean}>}
 */
const listEnvironment = (env) =>
	Object.keys(env)
		.sort()
		.map((name) => {
			const masked = isSecretName(name);
			return { name, value: masked ? MASK : `${env[name] ?? ""}`, masked };
		});

export { isSecretName, listEnvironment, MASK };
