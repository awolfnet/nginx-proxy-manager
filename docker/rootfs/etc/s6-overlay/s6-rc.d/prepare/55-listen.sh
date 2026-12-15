#!/command/with-contenv bash
# shellcheck shell=bash

# This command reads the `LISTEN_IPS` env var and makes nginx listen only on
# those addresses: the configs baked into the image (the fallback sites on 80/443
# and the admin interface) and the host configs already in /data/nginx.
#
# The backend renders host configs from the same env var and rewrites them all
# when the list changes, but nginx is already running by then. A reload can't
# move a port from all addresses to one address (bind() fails with "Address
# already in use"), so the listen lines have to be right before nginx starts.

set -e

LISTEN_MARKER=/data/nginx/.listen_addresses
LISTEN_PREVIOUS="$(cat "$LISTEN_MARKER" 2>/dev/null || true)"

log_info 'Listen addresses ...'

LISTEN_IPV4=()
LISTEN_IPV6=()
for ADDR in ${LISTEN_IPS//,/ }; do
	if [[ "$ADDR" =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]] \
		&& [ "${BASH_REMATCH[1]}" -le 255 ] && [ "${BASH_REMATCH[2]}" -le 255 ] \
		&& [ "${BASH_REMATCH[3]}" -le 255 ] && [ "${BASH_REMATCH[4]}" -le 255 ]; then
		LISTEN_IPV4+=("$ADDR")
	elif [[ "$ADDR" == *:* ]] && [[ "$ADDR" =~ ^[0-9A-Fa-f:.]+$ ]]; then
		if [ "$(is_true "${DISABLE_IPV6:-}")" = '1' ]; then
			echo "WARNING: LISTEN_IPS: ignoring ${ADDR}, IPv6 is disabled" >&2
		else
			LISTEN_IPV6+=("[${ADDR}]")
		fi
	else
		log_fatal "LISTEN_IPS: ${ADDR} is not an IP address"
	fi
done

LISTEN_ADDRS=("${LISTEN_IPV4[@]}" "${LISTEN_IPV6[@]}")
if [ -n "${LISTEN_IPS:-}" ] && [ "${#LISTEN_ADDRS[@]}" -eq 0 ]; then
	log_fatal "LISTEN_IPS is set but has no usable address"
fi

if [ "${#LISTEN_ADDRS[@]}" -gt 0 ]; then
	echo "Listening on: ${LISTEN_ADDRS[*]}"
else
	echo "Listening on all addresses (LISTEN_IPS is not set)"
fi

# The backend renders host configs from /app/templates. A volume mounted there keeps the
# templates of whatever version first filled it, and upgrading the image doesn't change them.
TEMPLATES=/app/templates
if is_mounted "$TEMPLATES"; then
	echo "WARNING: ${TEMPLATES} is mounted from outside the image. Host configs are rendered from those" >&2
	echo "         templates, not from this version's own, which can break hosts after an upgrade." >&2
	if [ "${#LISTEN_ADDRS[@]}" -gt 0 ] && ! grep -q 'listen_addresses' "${TEMPLATES}/_listen.conf" 2>/dev/null; then
		log_error "${TEMPLATES}/_listen.conf doesn't support LISTEN_IPS: new and edited hosts will listen on all addresses, and nginx will refuse to load them while it listens on ${LISTEN_ADDRS[*]}. Remove the mount on ${TEMPLATES}."
	fi
fi

# Nothing to rewrite when the list is unset now and was unset last time
if [ -n "${LISTEN_IPS:-}" ] || [ -n "$LISTEN_PREVIOUS" ]; then
	if [ "${#LISTEN_ADDRS[@]}" -gt 0 ]; then
		# Baked configs come fresh from the image, they only need changing when the list is set
		FILES="/etc/nginx/conf.d/default.conf /etc/nginx/conf.d/production.conf"
	else
		FILES=""
	fi
	FILES="$FILES $(find /data/nginx/proxy_host /data/nginx/redirection_host /data/nginx/dead_host \
		/data/nginx/stream /data/nginx/default_host /data/nginx/temp -maxdepth 1 -type f -name '*.conf' 2>/dev/null || true)"

	# Every `listen [<address>:]<port> <params>;` line, commented out or not, is replaced by
	# one line per address (or by the all-addresses pair when the list is empty). Lines that
	# differ only in the address collapse into one set per server block, so each address is
	# listed once. Running this again with the same list changes nothing.
	for FILE in $FILES; do
		if [ ! -f "$FILE" ]; then
			continue
		fi
		if is_mounted "$FILE"; then
			echo "WARNING: skipping ${FILE} — mounted file" >&2
			continue
		fi

		TMPFILE="${FILE}.tmp"
		if awk -v addrs="${LISTEN_ADDRS[*]}" -v ipv6off="$(is_true "${DISABLE_IPV6:-}")" '
			BEGIN { n = split(addrs, a, " ") }
			/^[ \t]*server[ \t]*\{/ { split("", seen) }
			{
				t = $0
				indent = $0
				sub(/[^ \t].*$/, "", indent)
				sub(/^[ \t]*/, "", t)
				sub(/^#[ \t]*/, "", t)
				if (t !~ /^listen[ \t]/) { print; next }
				sub(/^listen[ \t]+/, "", t)
				if (t ~ /^\[[0-9A-Fa-f:.]*\]:[0-9]+[ \t;]/) {
					sub(/^\[[0-9A-Fa-f:.]*\]:/, "", t)
				} else if (t ~ /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+:[0-9]+[ \t;]/) {
					sub(/^[0-9.]+:/, "", t)
				} else if (t !~ /^[0-9]+[ \t;]/) {
					print
					next
				}
				# Commented lines are IPv6 placeholders, the uncommented line of the set is kept
				if ($0 ~ /^[ \t]*#/) { next }
				if (t in seen) { next }
				seen[t] = 1
				if (n > 0) {
					for (i = 1; i <= n; i++) { print indent "listen " a[i] ":" t }
				} else {
					print indent "listen " t
					print indent (ipv6off == "1" ? "#" : "") "listen [::]:" t
				}
			}
		' "$FILE" > "$TMPFILE" && [ -s "$TMPFILE" ]; then
			if ! cmp -s "$TMPFILE" "$FILE"; then
				echo "- ${FILE}"
				# Write in place to keep the owner and mode
				cat "$TMPFILE" > "$FILE"
			fi
			rm -f "$TMPFILE"
		else
			rm -f "$TMPFILE"
			log_fatal "Failed to set listen addresses in ${FILE}"
		fi
	done
fi
