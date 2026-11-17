#!/bin/bash
# First deployment for the named domain only. Does not stop other applications.
set -euo pipefail
release=${1:?Release tag required}
[[ "$release" =~ ^[0-9]{8}T[0-9]{6}Z$ ]]
root=/opt/nyamplung
test "$(realpath "$root")" = /opt/nyamplung
test ! -e "$root/shared/runtime.env"
test ! -e /etc/nginx/sites-available/nyamplung.komunitech.id
test ! -e /etc/nginx/sites-enabled/nyamplung.komunitech.id
install -d -m 700 "$root/backups"
install -d -m 755 "$root/releases/$release" "$root/shared/assets"
tar -czf "$root/backups/nginx-before-$release.tar.gz" -C /etc nginx
tar -xzf "$root/incoming/release.tar.gz" -C "$root/releases/$release"
python3 "$root/releases/$release/deploy/init-host.py" "$release"
docker compose --env-file "$root/shared/runtime.env" -f "$root/releases/$release/deploy/compose.vps.yaml" config --quiet
install -m 644 "$root/releases/$release/deploy/nginx-http.conf" /etc/nginx/sites-available/nyamplung.komunitech.id
ln -s /etc/nginx/sites-available/nyamplung.komunitech.id /etc/nginx/sites-enabled/nyamplung.komunitech.id
nginx -t
systemctl reload nginx
certbot certonly --webroot -w /var/www/certbot -d nyamplung.komunitech.id --non-interactive
install -m 755 "$root/releases/$release/deploy/renew-nginx.sh" /etc/letsencrypt/renewal-hooks/deploy/nyamplung-nginx
docker compose --env-file "$root/shared/runtime.env" -f "$root/releases/$release/deploy/compose.vps.yaml" up -d db
docker compose --env-file "$root/shared/runtime.env" -f "$root/releases/$release/deploy/compose.vps.yaml" build app
