#!/bin/sh
# Certbot calls deploy hooks only after successful renewal.
set -eu
/usr/sbin/nginx -t
/usr/bin/systemctl reload nginx
