#!/bin/bash
# Deliberately refuses an existing application DB: no --clean, DROP or overwrite.
set -euo pipefail
release=${1:?Release tag required}
expected_archive=${2:?Expected snapshot SHA-256 required}
[[ "$release" =~ ^[0-9]{8}T[0-9]{6}Z$ ]]
[[ "$expected_archive" =~ ^[a-fA-F0-9]{64}$ ]]
root=/opt/nyamplung
test "$(realpath "$root")" = /opt/nyamplung
test ! -e "$root/shared/private/snapshot-prepared.json"
test ! -e "$root/shared/assets/lidar"
compose=(docker compose --env-file "$root/shared/runtime.env" -f "$root/releases/$release/deploy/compose.vps.yaml")
actual_archive=$(sha256sum "$root/incoming/snapshot.tar.gz" | cut -d' ' -f1)
test "${expected_archive,,}" = "$actual_archive"
test "$("${compose[@]}" exec -T db psql -U primestep -d postgres -Atc "SELECT count(*) FROM pg_database WHERE datname='primestep_live'")" = 0
install -d -m 700 "$root/backups/initial-snapshot"
if test ! -f "$root/backups/initial-snapshot/manifest.json"; then
    tar -xzf "$root/incoming/snapshot.tar.gz" -C "$root/backups/initial-snapshot"
fi
# The image's default DB already contains tiger/topology extension schemas.
# template0 gives pg_restore a fresh target without altering that default DB.
"${compose[@]}" exec -T db createdb -U primestep -T template0 primestep_live
"${compose[@]}" exec -T db pg_restore -U primestep -d primestep_live --single-transaction --exit-on-error --no-owner --no-acl < "$root/backups/initial-snapshot/database.dump"
cp -a "$root/backups/initial-snapshot/assets/." "$root/shared/assets/"
chown -R 10001:10001 "$root/shared/assets"
"${compose[@]}" run --rm --no-deps -T --user 0:0 \
  -v "$root/releases/$release/deploy:/deployment-scripts:ro" \
  -v "$root/backups/initial-snapshot:/snapshot:ro" \
  -v "$root/shared/private:/deployment-private" \
  app python /deployment-scripts/prepare-restored.py
"${compose[@]}" up -d app
for attempt in $(seq 1 30); do
    if curl --fail --silent http://127.0.0.1:8049/api/health; then break; fi
    sleep 2
done
curl --fail --silent http://127.0.0.1:8049/api/health
test ! -e "$root/current"
ln -s "$root/releases/$release" "$root/current"
install -m 644 "$root/releases/$release/deploy/nginx-https.conf" /etc/nginx/sites-available/nyamplung.komunitech.id
nginx -t
systemctl reload nginx
"${compose[@]}" ps
