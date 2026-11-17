"""First deployment only. Generate secrets on the VPS without printing them."""
import json
import os
from pathlib import Path
import re
import secrets
import sys

release = sys.argv[1]
assert re.fullmatch(r"[0-9]{8}T[0-9]{6}Z", release)
root = Path('/opt/nyamplung')
assert root.resolve() == root
private = root / 'shared/private'
private.mkdir(parents=True, exist_ok=True, mode=0o700)
os.chmod(private, 0o700)
environment = root / 'shared/runtime.env'
if environment.exists():
    raise SystemExit('Existing production environment: refuse to regenerate credentials.')
with environment.open('x', encoding='utf-8') as stream:
    os.chmod(environment, 0o600)
    stream.write(f'POSTGRES_PASSWORD={secrets.token_hex(32)}\nRELEASE_TAG={release}\n')
access = private / 'access.json'
with access.open('x', encoding='utf-8') as stream:
    os.chmod(access, 0o600)
    json.dump({'url': 'https://nyamplung.komunitech.id',
               'admin': {'email': 'admin@nyamplung.komunitech.id',
                         'password': secrets.token_urlsafe(24)},
               'demo_accounts': []}, stream, indent=2)
print('Production environment and private admin credentials generated (not displayed).')
