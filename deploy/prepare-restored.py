"""Validate a NEW restored snapshot and relocate Windows paths for Linux.

Run with the app image before exposing HTTP. Never run against an existing live DB.
The deployment marker and unreplaced Windows asset paths are additional safeguards.
"""
import hashlib
import json
import os
from pathlib import Path, PureWindowsPath
import secrets
import sys

sys.path.insert(0, '/app/backend')
from sqlalchemy import delete, select, text
from app import core, lidar, carbon, jobs
from app.auth import password_hash
from app.db import ASSET_DIR, SessionLocal
from app.models import LoginSession, User

private = Path('/deployment-private')
marker = private / 'snapshot-prepared.json'
if marker.exists():
    raise SystemExit('Snapshot already prepared; refusing to reset credentials or relocate again.')
manifest = json.loads(Path('/snapshot/manifest.json').read_text())
source_root = PureWindowsPath(manifest['source_asset_dir'])
assert source_root.is_absolute() and source_root.drive
assert ASSET_DIR == Path('/data/assets')

def sha256(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(4 * 1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()

verified = 0
for name, expected in manifest['sha256'].items():
    relative = Path(name)
    if relative.parts[0] != 'assets':
        continue
    target = ASSET_DIR.joinpath(*relative.parts[1:]).resolve()
    assert target.is_relative_to(ASSET_DIR)
    if sha256(target) != expected:
        raise ValueError(f'Asset checksum mismatch: {relative}')
    verified += 1

access_path = private / 'access.json'
access = json.loads(access_path.read_text())
with SessionLocal() as db:
    actual = {}
    for name in manifest['table_counts']:
        # Table names come from a local verified backup, still constrain identifiers.
        assert name.replace('_', '').isalnum()
        actual[name] = db.scalar(text(f'SELECT count(*) FROM "{name}"'))
    if actual != manifest['table_counts']:
        raise ValueError('Restored database row counts differ from the snapshot.')
    scans = list(db.scalars(select(lidar.Scan)))
    for scan in scans:
        relocated = []
        for filename in (scan.raw_path, scan.analysis_path):
            relative = PureWindowsPath(filename).relative_to(source_root)
            target = ASSET_DIR.joinpath(*relative.parts).resolve()
            assert target.is_relative_to(ASSET_DIR) and target.is_file()
            relocated.append(str(target))
        scan.raw_path, scan.analysis_path = relocated
        assert Path(scan.analysis_path).stat().st_size == scan.point_count * 10 * 8
    demo_users = list(db.scalars(select(User).where(User.is_demo.is_(True))))
    for user in demo_users:
        password = secrets.token_urlsafe(24)
        user.password_hash = password_hash(password)
        access['demo_accounts'].append({'email': user.email, 'role': user.role, 'password': password})
    if db.scalar(select(User).where(User.email == access['admin']['email'])):
        raise ValueError('Production administrator already exists; refusing to overwrite.')
    db.add(User(id='nyamplung-production-admin', name='Administrator Nyamplung',
                email=access['admin']['email'], role='admin', is_demo=False,
                password_hash=password_hash(access['admin']['password'])))
    # Sessions from the local source must not be valid on the new public deployment.
    db.execute(delete(LoginSession))
    with access_path.open('w', encoding='utf-8') as stream:
        os.chmod(access_path, 0o600)
        json.dump(access, stream, indent=2)
    db.commit()
summary = {'verified_asset_files': verified, 'source_table_counts': actual,
           'scans': [{'id': scan.id, 'points': scan.point_count, 'demo': scan.is_demo} for scan in scans],
           'demo_passwords_rotated': len(demo_users), 'production_admin_created': True,
           'local_sessions_not_migrated': True}
with marker.open('x', encoding='utf-8') as stream:
    json.dump(summary, stream, indent=2)
print(json.dumps(summary))
