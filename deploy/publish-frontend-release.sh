#!/bin/bash
# Frontend-only update. Explicitly refuses backend/schema/dependency changes.
set -euo pipefail
release=${1:?New release tag required}
[[ "$release" =~ ^[0-9]{8}T[0-9]{6}Z$ ]]
root=/opt/nyamplung
previous=$(realpath "$root/current")
[[ "$previous" == /opt/nyamplung/releases/* ]]
target="$root/releases/$release"
test ! -e "$target"
install -d -m 755 "$target"
tar -xzf "$root/incoming/release-$release.tar.gz" -C "$target"
diff -qr "$previous/backend/app" "$target/backend/app"
cmp "$previous/backend/requirements.lock.txt" "$target/backend/requirements.lock.txt"
cp "$root/shared/runtime.env" "$root/backups/runtime-before-$release.env"
compose=(docker compose --env-file "$root/shared/runtime.env" -f "$target/deploy/compose.vps.yaml")
RELEASE_TAG="$release" "${compose[@]}" build app
RELEASE_TAG="$release" "${compose[@]}" up -d --no-deps app
healthy=false
for attempt in $(seq 1 30); do
    if curl --fail --silent http://127.0.0.1:8049/api/health; then healthy=true; break; fi
    sleep 2
done
if ! "$healthy"; then
    docker compose --env-file "$root/shared/runtime.env" -f "$previous/deploy/compose.vps.yaml" up -d --no-deps app
    echo 'Health check failed; previous frontend image restored.' >&2
    exit 1
fi
# Keep generated secrets unchanged; only advance the release tag.
sed -i "s/^RELEASE_TAG=.*/RELEASE_TAG=$release/" "$root/shared/runtime.env"
chmod 600 "$root/shared/runtime.env"
test -L "$root/current"
ln -sfn "$target" "$root/current"
"${compose[@]}" ps
