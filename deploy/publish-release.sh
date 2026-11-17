#!/bin/bash
# Full application update (backend and frontend). Takes a consistent backup
# first because the new image may apply additive schema migrations on start.
# Only use for releases whose migrations stay compatible with the previous
# image (new tables/columns only), so the automatic rollback remains valid.
set -euo pipefail
release=${1:?New release tag required}
[[ "$release" =~ ^[0-9]{8}T[0-9]{6}Z$ ]]
root=/opt/nyamplung
previous=$(realpath "$root/current")
[[ "$previous" == /opt/nyamplung/releases/* ]]
target="$root/releases/$release"
test ! -e "$target"
test -f "$root/incoming/release-$release.tar.gz"
cmp "$previous/backend/requirements.lock.txt" <(tar -xzOf "$root/incoming/release-$release.tar.gz" backend/requirements.lock.txt)
bash "$previous/deploy/backup-vps.sh"
install -d -m 755 "$target"
tar -xzf "$root/incoming/release-$release.tar.gz" -C "$target"
cp "$root/shared/runtime.env" "$root/backups/runtime-before-$release.env"
compose=(docker compose --env-file "$root/shared/runtime.env" -f "$target/deploy/compose.vps.yaml")
RELEASE_TAG="$release" "${compose[@]}" build app
RELEASE_TAG="$release" "${compose[@]}" up -d --no-deps app
healthy=false
for attempt in $(seq 1 45); do
    if curl --fail --silent http://127.0.0.1:8049/api/health; then healthy=true; break; fi
    sleep 2
done
if ! "$healthy"; then
    docker compose --env-file "$root/shared/runtime.env" -f "$previous/deploy/compose.vps.yaml" up -d --no-deps app
    echo 'Health check failed; previous image restored. Additive tables, if created, were left in place.' >&2
    exit 1
fi
# Keep generated secrets unchanged; only advance the release tag.
sed -i "s/^RELEASE_TAG=.*/RELEASE_TAG=$release/" "$root/shared/runtime.env"
chmod 600 "$root/shared/runtime.env"
test -L "$root/current"
ln -sfn "$target" "$root/current"
"${compose[@]}" ps
