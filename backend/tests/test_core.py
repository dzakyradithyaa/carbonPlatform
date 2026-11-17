import io
from concurrent.futures import ThreadPoolExecutor
from PIL import Image
from fastapi.testclient import TestClient
from sqlalchemy import text
from app.main import app
from conftest import ok


def test_permissions_csrf_and_private_evidence(world, inventory):
    client, tree = inventory["client"], inventory["tree"]
    survey = inventory["surveys"][0]
    viewer, outsider, surveyor = (world["client"](role) for role in ("viewer", "outsider", "surveyor"))
    assert viewer.post('/api/trees', json={"site_id":"site", "tag":"blocked", "longitude":110, "latitude":-7}).status_code == 403
    assert outsider.get('/api/trees?site_id=site').status_code == 403
    assert surveyor.post('/api/carbon/models', json={}).status_code == 403
    assert viewer.get('/api/admin/users').status_code == 403
    assert client.post('/api/surveys', json={}, headers={"X-CSRF-Token":"wrong"}).status_code == 403
    assert client.post('/api/surveys', json={}, headers={"Origin":"https://untrusted.test"}).status_code == 403
    content = io.BytesIO()
    Image.new('RGB', (4, 4), 'green').save(content, 'PNG')
    attachment = ok(client.post(f'/api/trees/{tree["id"]}/attachments', data={"survey_id":survey["id"]}, files={"file":("evidence.png",content.getvalue(),"image/png")}), 201)
    assert "stored_path" not in attachment
    assert viewer.get(attachment["url"]).content == content.getvalue()
    assert outsider.get(attachment["url"]).status_code == 403
    anonymous = TestClient(app)
    try:
        assert anonymous.get(attachment["url"]).status_code == 401
    finally:
        anonymous.close()


def test_revision_history_and_spatial_query(world, inventory):
    client, tree, obs = inventory["client"], inventory["tree"], inventory["observations"][0]
    changed = ok(client.patch(f'/api/trees/{tree["id"]}', json={"revision":tree["revision"], "reason":"Verified GPS correction", "survey_id":inventory["surveys"][1]["id"], "longitude":110.2851}))
    assert changed["revision"] == tree["revision"] + 1
    assert client.patch(f'/api/trees/{tree["id"]}', json={"revision":tree["revision"],"reason":"Stale GPS correction","longitude":110.2852}).status_code == 409
    june = ok(client.get(f'/api/trees/{tree["id"]}?survey_id={inventory["surveys"][0]["id"]}'))
    assert june["longitude"] == 110.285
    spatial = ok(client.get('/api/trees?site_id=site&bbox=110.28505,-7.886,110.286,-7.884'))
    assert [t["id"] for t in spatial] == [tree["id"]]
    with world["engine"].connect() as db:
        assert db.scalar(text('SELECT ST_SRID(geom) FROM trees')) == 4326
    successor = ok(client.post(f'/api/observations/{obs["id"]}/correct', json={"revision":obs["revision"],"reason":"Remeasured trunk","dbh_cm":21}), 201)
    assert successor["supersedes_id"] == obs["id"] and successor["status"] == "draft"
    assert client.post(f'/api/observations/{obs["id"]}/correct', json={"revision":obs["revision"],"reason":"Competing correction","dbh_cm":23}).status_code == 409
    history = ok(client.get(f'/api/trees/{tree["id"]}'))
    assert len(history["observations"]) == 3
    assert next(o for o in history["observations"] if o["id"] == obs["id"])["dbh_cm"] == 20


def test_import_preview_atomic_commit_idempotency_and_csv_safety(world, inventory):
    client, survey = inventory["client"], inventory["surveys"][0]
    def preview(source):
        return ok(client.post('/api/imports/preview', data={"site_id":"site","survey_id":survey["id"]}, files={"file":("trees.csv",source,"text/csv")}))
    invalid = preview('tag,longitude,latitude,dbh_cm\nVALID,110.285,-7.885,20\nBAD,900,-7.885,22\n')
    assert invalid["valid_rows"] == 1 and len(invalid["errors"]) == 1
    assert client.post(f'/api/imports/{invalid["id"]}/commit').status_code == 422
    assert len(ok(client.get('/api/trees?site_id=site'))) == 1
    source = 'tag,longitude,latitude,dbh_cm,height_m,condition\n=FORMULA,110.285,-7.885,20,10,alive\nSECOND,110.2852,-7.8851,21,11,alive\n'
    staged = preview(source)
    assert staged["valid_rows"] == 2 and not staged["errors"]
    committed = ok(client.post(f'/api/imports/{staged["id"]}/commit'))
    assert committed["trees_created"] == 2
    assert ok(client.post(f'/api/imports/{staged["id"]}/commit'))["already_committed"]
    assert preview(source)["id"] == staged["id"]
    assert len(ok(client.get('/api/trees?site_id=site'))) == 3
    export = client.get('/api/exports/trees?site_id=site&format=csv')
    assert export.status_code == 200 and "'=FORMULA" in export.text
    geojson = ok(client.get('/api/exports/trees?site_id=site&format=geojson'))
    assert len(geojson["features"]) == 3


def test_simultaneous_tree_corrections_have_one_winner(world, inventory):
    first, second = inventory['client'], world['client']()
    tree = inventory['tree']
    def update(item):
        client, longitude = item
        return client.patch(f'/api/trees/{tree["id"]}', json={'revision':tree['revision'],'longitude':longitude,'reason':'Concurrent GPS correction'}).status_code
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(update, [(first,110.2851),(second,110.2852)]))
    assert sorted(results) == [200,409]
    actual = ok(first.get(f'/api/trees/{tree["id"]}'))
    assert actual['revision'] == tree['revision'] + 1
