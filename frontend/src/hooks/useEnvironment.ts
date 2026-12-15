import { useQuery } from "@tanstack/react-query";
import { type EnvironmentVariable, getEnvironment } from "src/api/backend";

const fetchEnvironment = () => getEnvironment();

const useEnvironment = (options = {}) => {
	return useQuery<EnvironmentVariable[], Error>({
		queryKey: ["environment"],
		queryFn: fetchEnvironment,
		staleTime: 30 * 1000,
		...options,
	});
};

export { fetchEnvironment, useEnvironment };
