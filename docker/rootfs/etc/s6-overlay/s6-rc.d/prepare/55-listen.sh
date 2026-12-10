#!/command/with-contenv bash
# shellcheck shell=bash

# This command reads the `NPM_LISTEN_IPS` env var and, when it is set, makes the
# nginx configs baked into the image (the fallback sites on 80/443 and the admin
# interface) listen only on those addresses instead of on all of them.
# Host configs in /data/nginx are rendered by the backend from the same env var.

set -e

if [ -z "${NPM_LISTEN_IPS:-}" ]; then
	return 0 2>/dev/null || exit 0
fi

log_info 'Listen addresses ...'

LISTEN_IPV4=()
LISTEN_IPV6=()
for ADDR in ${NPM_LISTEN_IPS//,/ }; do
	if [[ "$ADDR" =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]] \
		&& [ "${BASH_REMATCH[1]}" -le 255 ] && [ "${BASH_REMATCH[2]}" -le 255 ] \
		&& [ "${BASH_REMATCH[3]}" -le 255 ] && [ "${BASH_REMATCH[4]}" -le 255 ]; then
		LISTEN_IPV4+=("$ADDR")
	elif [[ "$ADDR" == *:* ]] && [[ "$ADDR" =~ ^[0-9A-Fa-f:.]+$ ]]; then
		if [ "$(is_true "${DISABLE_IPV6:-}")" = '1' ]; then
			echo "WARNING: NPM_LISTEN_IPS: ignoring ${ADDR}, IPv6 is disabled" >&2
		else
			LISTEN_IPV6+=("[${ADDR}]")
		fi
	else
		log_fatal "NPM_LISTEN_IPS: ${ADDR} is not an IP address"
	fi
done

LISTEN_ADDRS=("${LISTEN_IPV4[@]}" "${LISTEN_IPV6[@]}")
if [ "${#LISTEN_ADDRS[@]}" -eq 0 ]; then
	log_fatal "NPM_LISTEN_IPS is set but has no usable address"
fi

echo "Listening on: ${LISTEN_ADDRS[*]}"

# `listen <port> ...;` becomes one `listen <address>:<port> ...;` per address and
# `listen [::]:<port> ...;` is commented out, so every address is listed exactly once.
# Lines already bound to an address don't match, so running this again changes nothing.
for FILE in /etc/nginx/conf.d/default.conf /etc/nginx/conf.d/production.conf; do
	if [ ! -f "$FILE" ]; then
		continue
	fi
	if is_mounted "$FILE"; then
		echo "WARNING: skipping ${FILE} — mounted file" >&2
		continue
	fi

	echo "- ${FILE}"
	TMPFILE="${FILE}.tmp"
	if awk -v addrs="${LISTEN_ADDRS[*]}" '
		BEGIN { n = split(addrs, a, " ") }
		match($0, /^[ \t]*listen[ \t]+\[::\]:[0-9]+[ ;]/) {
			sub(/listen/, "#listen")
			print
			next
		}
		match($0, /^[ \t]*listen[ \t]+[0-9]+[ ;]/) {
			indent = $0
			sub(/listen.*$/, "", indent)
			rest = $0
			sub(/^[ \t]*listen[ \t]+/, "", rest)
			for (i = 1; i <= n; i++) {
				print indent "listen " a[i] ":" rest
			}
			next
		}
		{ print }
	' "$FILE" > "$TMPFILE" && [ -s "$TMPFILE" ]; then
		mv "$TMPFILE" "$FILE"
	else
		rm -f "$TMPFILE"
		log_fatal "Failed to set listen addresses in ${FILE}"
	fi
done
