"""Versioned initial schema with PostGIS indexes; safe to run again on restart."""
from sqlalchemy import text
from .db import Base, engine


def migrate():
    Base.metadata.create_all(engine)
    with engine.begin() as connection:
        connection.execute(text("CREATE TABLE IF NOT EXISTS schema_migrations (version VARCHAR(40) PRIMARY KEY, applied_at VARCHAR(40) NOT NULL)"))
        existing = set(connection.execute(text("SELECT version FROM schema_migrations")).scalars())
        if '001_initial' not in existing:
            if engine.dialect.name == 'postgresql':
                connection.execute(text('CREATE EXTENSION IF NOT EXISTS postgis'))
                connection.execute(text('ALTER TABLE trees ADD COLUMN IF NOT EXISTS geom geometry(Point,4326) GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(longitude,latitude),4326)) STORED'))
                connection.execute(text('CREATE INDEX IF NOT EXISTS ix_trees_geom ON trees USING GIST (geom)'))
                connection.execute(text('ALTER TABLE tree_geometry_revisions ADD COLUMN IF NOT EXISTS geom geometry(Point,4326) GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(longitude,latitude),4326)) STORED'))
                connection.execute(text('CREATE INDEX IF NOT EXISTS ix_tree_geometry_geom ON tree_geometry_revisions USING GIST (geom)'))
            from .models import now
            connection.execute(text('INSERT INTO schema_migrations(version,applied_at) VALUES (:version,:at)'), {'version':'001_initial','at':now()})
        if '002_processing_jobs' not in existing:
            from .models import now
            connection.execute(text('INSERT INTO schema_migrations(version,applied_at) VALUES (:version,:at)'), {'version':'002_processing_jobs','at':now()})
        if '003_field_protocol' not in existing:
            from .models import now
            connection.execute(text('INSERT INTO schema_migrations(version,applied_at) VALUES (:version,:at)'), {'version':'003_field_protocol','at':now()})
