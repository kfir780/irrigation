#!/bin/sh
# Checks a built backend image before it is published (the image is public):
#   - no secret or data file in it: .env, .env.*, secrets.h, SQLite files;
#   - it runs as a non-root user.
# Reads the image's files without running it, so it works for an ARM64 image on any machine.
# Usage: docker/check-image.sh <image>
set -eu

image="${1:?usage: docker/check-image.sh <image>}"
container="$(docker create "$image")"
trap 'docker rm "$container" >/dev/null' EXIT

found="$(docker export "$container" | tar -t \
  | grep -E '(^|/)(\.env|\.env\..*|secrets\.h|.*\.(db|db-wal|db-shm|db-journal|sqlite|sqlite3))$' \
  || true)"
if [ -n "$found" ]; then
  echo "FAIL: the image contains files that must never be published:" >&2
  echo "$found" >&2
  exit 1
fi

user="$(docker image inspect --format '{{.Config.User}}' "$image")"
case "$user" in
  '' | root | 0 | 0:*)
    echo "FAIL: the image runs as root (USER is '${user}')" >&2
    exit 1
    ;;
esac

echo "OK: no secret or data files, runs as '${user}'"
