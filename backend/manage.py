"""Local administration and verified backups for the bundled PostGIS stack."""
import argparse
from datetime import datetime, timezone
from getpass import getpass
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
from uuid import uuid4

import psycopg
from psycopg import sql
from sqlalchemy import select
from sqlalchemy.engine import make_url

from app import core, lidar, carbon, jobs, fieldwork  # register all model tables
from app.auth import password_hash
from app.db import ASSET_DIR, DATABASE_URL, SessionLocal
from app.migrate import migrate
from app.models import User

ROOT = Path(__file__).resolve().parents[1]
COMPOSE = ['docker', 'compose', '-f', str(ROOT / 'compose.yaml'), 'exec', '-T', 'db']


def sha256(path):
    result = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            result.update(chunk)
    return result.hexdigest()


def connection(database=None, autocommit=False):
    config = make_url(DATABASE_URL)
    return psycopg.connect(host=config.host, port=config.port, user=config.username,
        password=config.password, dbname=database or config.database, autocommit=autocommit)


def run_pg(program, database, *arguments, stdout=None, stdin=None):
    user = make_url(DATABASE_URL).username
    subprocess.run([*COMPOSE, program, '-U', user, '-d', database, *arguments],
        check=True, stdin=stdin, stdout=stdout)


def counts(db):
    names = [r[0] for r in db.execute("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> 'spatial_ref_sys' ORDER BY tablename")]
    return {name: db.execute(sql.SQL('SELECT count(*) FROM public.{}').format(sql.Identifier(name))).fetchone()[0] for name in names}


def referenced_assets(db, asset_root):
    """Map only paths explicitly referenced by the database snapshot."""
    result = {}
    for filename, expected in db.execute('SELECT stored_path, sha256 FROM attachments'):
        path = (asset_root / filename).resolve()
        if not path.is_relative_to(asset_root):
            raise ValueError('Attachment path is outside ASSET_DIR')
        result[path.relative_to(asset_root).as_posix()] = expected
    for raw, analysis, raw_sha, manifest in db.execute('SELECT raw_path, analysis_path, source_sha256, manifest FROM lidar_scans'):
        for filename, expected in ((raw, raw_sha), (analysis, manifest.get('analysis_sha256'))):
            path = Path(filename).resolve()
            if not path.is_relative_to(asset_root):
                raise ValueError(f'Scan asset is outside configured ASSET_DIR: {path.name}. Set the correct ASSET_DIR before backup.')
            result[path.relative_to(asset_root).as_posix()] = expected
        index = manifest.get('spatial_index')
        if index:
            for filename, expected in index['files'].items():
                path = (Path(analysis).parent / index['directory'] / filename).resolve()
                if not path.is_relative_to(asset_root):
                    raise ValueError('Index asset is outside ASSET_DIR')
                result[path.relative_to(asset_root).as_posix()] = expected
    return result


def backup():
    # An exported snapshot makes row counts, asset references and pg_dump agree
    # even while the application receives new writes. Referenced assets are immutable.
    destination = ROOT / 'backups' / (datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '-' + uuid4().hex[:8])
    destination.mkdir(parents=True, exist_ok=False)
    database = make_url(DATABASE_URL).database
    with connection() as db:
        db.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
        snapshot = db.execute('SELECT pg_export_snapshot()').fetchone()[0]
        table_counts = counts(db)
        references = referenced_assets(db, ASSET_DIR)
        with (destination / 'database.dump').open('xb') as stream:
            run_pg('pg_dump', database, '-Fc', '--no-owner', '--no-acl', '--exclude-schema=primestep_test_*', '--snapshot=' + snapshot, stdout=stream)
    for relative, expected in references.items():
        source, target = ASSET_DIR / relative, destination / 'assets' / relative
        if expected and sha256(source) != expected:
            raise ValueError(f'Asset checksum failed: {relative}')
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)
    checksums = {path.relative_to(destination).as_posix(): sha256(path) for path in destination.rglob('*') if path.is_file()}
    manifest = {'version': 1, 'created_at': datetime.now(timezone.utc).isoformat(),
        'source_asset_dir': str(ASSET_DIR), 'table_counts': table_counts, 'sha256': checksums}
    (destination / 'manifest.json').write_text(json.dumps(manifest, indent=2), encoding='utf-8')
    print(destination)
    return destination


def verify_restore(directory):
    directory = directory.resolve()
    manifest = json.loads((directory / 'manifest.json').read_text(encoding='utf-8'))
    if manifest.get('version') != 1:
        raise ValueError('Unsupported backup version')
    for relative, expected in manifest['sha256'].items():
        path = (directory / relative).resolve()
        if not path.is_relative_to(directory) or sha256(path) != expected:
            raise ValueError(f'Backup checksum failed: {relative}')
    # Always restore into a NEW temporary database. Never replace the live one.
    temporary = 'primestep_restore_' + uuid4().hex
    assert re.fullmatch(r'primestep_restore_[a-f0-9]{32}', temporary)
    with connection('postgres', autocommit=True) as admin:
        admin.execute(sql.SQL('CREATE DATABASE {}').format(sql.Identifier(temporary)))
    try:
        with (directory / 'database.dump').open('rb') as stream:
            run_pg('pg_restore', temporary, '--clean', '--if-exists', '--exit-on-error', '--no-owner', '--no-acl', stdin=stream)
        with connection(temporary) as restored:
            actual = counts(restored)
            if actual != manifest['table_counts']:
                raise ValueError('Restored table counts do not match the database snapshot')
            restored.execute('SELECT PostGIS_Version()').fetchone()
            original_root = Path(manifest['source_asset_dir']).resolve()
            for relative, expected in referenced_assets(restored, original_root).items():
                restored_path = directory / 'assets' / relative
                if expected and sha256(restored_path) != expected:
                    raise ValueError(f'Restored asset checksum failed: {relative}')
            # Exercise portable path relocation in the disposable database.
            for scan_id, raw, analysis in restored.execute('SELECT id, raw_path, analysis_path FROM lidar_scans').fetchall():
                moved = [str(directory / 'assets' / Path(p).relative_to(original_root)) for p in (raw, analysis)]
                restored.execute('UPDATE lidar_scans SET raw_path=%s, analysis_path=%s WHERE id=%s', (*moved, scan_id))
            rows = restored.execute('SELECT point_count,analysis_path FROM lidar_scans').fetchall()
            for point_count, filename in rows:
                if Path(filename).stat().st_size != point_count * lidar.WIDTH * 8:
                    raise ValueError('Restored scan length disagrees with its point count')
        print(json.dumps({'verified': True, 'tables': len(actual), 'records': sum(actual.values()), 'files': len(manifest['sha256']), 'backup': str(directory)}))
    finally:
        with connection('postgres', autocommit=True) as admin:
            admin.execute(sql.SQL('DROP DATABASE {} WITH (FORCE)').format(sql.Identifier(temporary)))


def create_admin(email, name):
    password = getpass('New administrator password (minimum 12 characters): ')
    if len(password) < 12:
        raise ValueError('Password must contain at least 12 characters')
    if password != getpass('Repeat password: '):
        raise ValueError('Passwords do not match')
    with SessionLocal() as db:
        if db.scalar(select(User.id).where(User.email == email.lower())):
            raise ValueError('An account with this email already exists')
        db.add(User(name=name, email=email.lower(), role='admin', password_hash=password_hash(password)))
        db.commit()
    print('Administrator created. Sign in to create a site and assign users.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('migrate')
    commands.add_parser('backup')
    restore = commands.add_parser('verify-restore'); restore.add_argument('directory', type=Path)
    admin = commands.add_parser('create-admin'); admin.add_argument('--email', required=True); admin.add_argument('--name', required=True)
    args = parser.parse_args()
    if args.command == 'migrate': migrate(); print('Schema is current.')
    elif args.command == 'backup': backup()
    elif args.command == 'verify-restore': verify_restore(args.directory)
    elif args.command == 'create-admin': migrate(); create_admin(args.email, args.name)
