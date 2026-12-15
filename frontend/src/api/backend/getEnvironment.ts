import * as api from "./base";
import type { EnvironmentVariable } from "./models";

export async function getEnvironment(): Promise<EnvironmentVariable[]> {
	return await api.get({
		url: "/environment",
	});
}
