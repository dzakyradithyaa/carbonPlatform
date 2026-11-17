#!/bin/bash
# Manual consistent backup. Briefly stops ONLY nyamplung-app-1 to quiesce writes.
# Keep all backup generations until an operator chooses a retention policy.
set -euo pipefail
umask 077
root=/opt/nyamplung
test "$(realpath "$root")" = /opt/nyamplung
test -f "$root/shared/private/snapshot-prepared.json"
release_dir=$(realpath "$root/current")
[[ "$release_dir" == /opt/nyamplung/releases/* ]]
destination="$root/backups/live-$(date -u +%Y%m%dT%H%M%SZ)"
test ! -e "$destination"
mkdir -m 700 "$destination"
compose=(docker compose --env-file "$root/shared/runtime.env" -f "$release_dir/deploy/compose.vps.yaml")
test -n "$("${compose[@]}" ps --status running -q app)"
trap '"${compose[@]}" start app' EXIT
"${compose[@]}" stop -t 30 app
"${compose[@]}" exec -T db pg_dump -U primestep -d primestep_live -Fc --no-owner --no-acl > "$destination/database.dump"
tar -czf "$destination/assets.tar.gz" -C "$root/shared" assets
cp "$root/shared/runtime.env" "$destination/runtime.env"
cp "$root/shared/private/access.json" "$destination/access.json"
cp "$release_dir/deploy/compose.vps.yaml" "$destination/compose.vps.yaml"
cp "$release_dir/deploy/Dockerfile" "$destination/Dockerfile"
docker image inspect "nyamplung:$(basename "$release_dir")" --format '{{.Id}}' > "$destination/image-id.txt"
cd "$destination"
sha256sum database.dump assets.tar.gz runtime.env access.json compose.vps.yaml Dockerfile image-id.txt > SHA256SUMS
printf 'Backup created: %s\n' "$destination"
