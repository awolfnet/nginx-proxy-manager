#!/command/with-contenv bash
# shellcheck shell=bash

# Prints the environment the services start with, so a deployment can be checked
# from the container log. These are the variables in s6's container environment,
# including those set by the earlier prepare steps (e.g. Docker secrets).
# Values of variables whose name looks like a secret are masked; keep this rule in
# step with backend/lib/environment.js.

set -e

log_info 'Environment ...'

ENV_DIR=/var/run/s6/container_environment
for FILE in $(find "$ENV_DIR" -maxdepth 1 -type f | sort); do
	NAME="${FILE##*/}"
	if [[ "$NAME" != *__FILE ]] && [[ "${NAME^^}" =~ (PASS|SECRET|TOKEN|KEY|PRIVATE|CREDENTIAL) ]]; then
		VALUE='******'
	else
		VALUE="$(cat "$FILE")"
	fi
	echo "${NAME}=${VALUE}"
done
