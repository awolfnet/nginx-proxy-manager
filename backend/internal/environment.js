import { listEnvironment } from "../lib/environment.js";

const internalEnvironment = {
	/**
	 * @param   {Access} access
	 * @returns {Promise<Array>}
	 */
	getAll: async (access) => {
		await access.can("environment:list");
		return listEnvironment(process.env);
	},
};

export default internalEnvironment;
