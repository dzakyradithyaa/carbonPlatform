"""HTTP integration fixtures using an isolated, disposable PostGIS schema.

The normal application's schema, records and assets are never mutated.
"""
import os
import re
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import MetaData, create_engine, text
from sqlalchemy.orm import sessionmaker

from app import core, lidar
from app.auth import password_hash
from app.db import Base, DATABASE_URL, get_db
from app.main import app
from app.models import Membership, Site, User


@pytest.fixture
def world(tmp_path, monkeypatch):
    url = os.environ.get("TEST_DATABASE_URL", DATABASE_URL)
    assert url.startswith("postgresql"), "Integration tests require PostgreSQL/PostGIS"
    schema = "primestep_test_" + uuid4().hex
    assert re.fullmatch(r"primestep_test_[a-f0-9]{32}", schema)
    control = create_engine(url)
    with control.begin() as connection:
        connection.execute(text(f'CREATE SCHEMA "{schema}"'))
    engine = create_engine(url, connect_args={"options": f"-csearch_path={schema},public"})
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    clients = []
    try:
        # An explicit schema prevents reflection from treating public tables as
        # existing test tables. The application's unqualified SQL uses search_path.
        metadata = MetaData()
        for table in Base.metadata.sorted_tables:
            table.to_metadata(metadata, schema=schema)
        metadata.create_all(engine, checkfirst=False)
        with engine.begin() as connection:
            connection.execute(text('ALTER TABLE trees ADD COLUMN geom geometry(Point,4326) GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(longitude,latitude),4326)) STORED'))
            connection.execute(text('CREATE INDEX ON trees USING GIST (geom)'))
        with factory() as db:
            for role in ("admin", "researcher", "surveyor", "viewer", "outsider"):
                db.add(User(id=role, name=role, email=f"{role}@test.local", role="viewer" if role == "outsider" else role, password_hash=password_hash("TestPassword2026!")))
            db.add(Site(id="site", name="Integration test site", latitude=-7.885, longitude=110.285, description="Disposable test fixture"))
            db.flush()
            for role in ("researcher", "surveyor", "viewer"):
                db.add(Membership(user_id=role, site_id="site"))
            db.commit()
        monkeypatch.setattr(core, "ASSET_DIR", tmp_path)
        monkeypatch.setattr(lidar, "ASSET_DIR", tmp_path)
        def database():
            with factory() as session:
                yield session
        app.dependency_overrides[get_db] = database
        def client(role="researcher"):
            # Do not enter TestClient's lifespan: it seeds the development DB.
            instance = TestClient(app)
            clients.append(instance)
            response = instance.post("/api/auth/login", json={"email": f"{role}@test.local", "password": "TestPassword2026!"})
            assert response.status_code == 200, response.text
            instance.headers["X-CSRF-Token"] = response.json()["csrf_token"]
            return instance
        yield {"client": client, "db": factory, "engine": engine, "assets": tmp_path, "schema": schema}
    finally:
        app.dependency_overrides.clear()
        for instance in clients:
            instance.close()
        engine.dispose()
        with control.begin() as connection:
            connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        control.dispose()


def ok(response, code=200):
    assert response.status_code == code, response.text
    return response.json()


@pytest.fixture
def inventory(world):
    client = world["client"]()
    surveys = [ok(client.post("/api/surveys", json={"site_id": "site", "name": name, "acquired_at": date}), 201) for name, date in (("June", "2026-06-15"), ("October", "2026-10-15"))]
    tree = ok(client.post("/api/trees", json={"site_id": "site", "survey_id": surveys[0]["id"], "tag": "TEST-001", "longitude": 110.285, "latitude": -7.885}), 201)
    observations = []
    for survey, dbh in zip(surveys, (20, 22)):
        row = ok(client.post(f'/api/trees/{tree["id"]}/observations', json={"survey_id": survey["id"], "observed_at": survey["acquired_at"], "dbh_cm": dbh, "height_m": 10, "condition": "alive"}), 201)
        observations.append(ok(client.post(f'/api/observations/{row["id"]}/review', json={"status": "approved", "reason": "Test fixture verification", "revision": row["revision"]})))
    return {"client": client, "surveys": surveys, "tree": tree, "observations": observations}
