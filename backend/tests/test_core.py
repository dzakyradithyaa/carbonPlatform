import io
import math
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

def test_inventory_import_groups_stems_and_links_plot_records(world, inventory):
    client, survey = inventory["client"], inventory["surveys"][0]
    source = (
        "plot,tag,species,stem_no,dbh_cm,x_m,y_m,plot_longitude,plot_latitude,height_m,condition\n"
        "PLOT-A,TREE-01,Shorea sp.,1,20,2,4,110.286,-7.885,12,alive\n"
        "PLOT-A,TREE-01,,2,30,,,,12,alive\n"
        "PLOT-A,TREE-02,Gonystylus sp.,1,22,5,6,110.286,-7.885,11,alive\n"
    )
    staged = ok(client.post(
        "/api/imports/preview",
        data={"site_id": "site", "survey_id": survey["id"], "source_filename": "inventaris-peneliti.xlsx"},
        files={"file": ("normalized.csv", source, "text/csv")},
    ))
    assert staged["filename"] == "inventaris-peneliti.xlsx"
    assert (staged["source_rows"], staged["valid_rows"], staged["plots_count"], staged["stems_count"]) == (3, 2, 1, 3)
    first = next(row for row in staged["preview"] if row["tree"]["tag"] == "TREE-01")
    assert len(first["observation"]["branches"]) == 2
    assert abs(first["observation"]["dbh_cm"] - math.sqrt(20**2 + 30**2)) < 0.001
    assert first["plot"]["code"] == "PLOT-A" and first["plot_position"] == {"x_m": 2.0, "y_m": 4.0}

    committed = ok(client.post(f'/api/imports/{staged["id"]}/commit'))
    assert (committed["trees_created"], committed["observations_created"], committed["plots_created_or_linked"], committed["plot_records_created"]) == (2, 2, 1, 2)
    survey_detail = ok(client.get(f'/api/fieldwork/surveys/{survey["id"]}'))
    plot = next(item for item in survey_detail["plots"] if item["code"] == "PLOT-A")
    detail = ok(client.get(f'/api/fieldwork/plots/{plot["id"]}'))
    assert detail["summary"]["trees"] == 2
    assert detail["summary"]["trees_without_plot_position"] == 0
    inventory_trees = ok(client.get(f'/api/trees?site_id=site&survey_id={survey["id"]}'))
    tree_row = next(item for item in inventory_trees if item["tag"] == "TREE-01")
    tree_detail = ok(client.get(f'/api/trees/{tree_row["id"]}?survey_id={survey["id"]}'))
    assert len(tree_detail["observation"]["branches"]) == 2

    plot_row = next(item for item in detail["trees"] if item["tree"]["tag"] == "TREE-01")
    corrected = ok(client.patch(f'/api/fieldwork/plot-trees/{plot_row["id"]}', json={
        "revision": plot_row["revision"], "reason": "Koreksi diameter per batang",
        "branches": [{"label": "Batang 1", "diameter_cm": 21}, {"label": "Batang 2", "diameter_cm": 31}],
    }))
    corrected_branches = corrected["observation"]["branches"]
    assert [round(item["diameter_cm"]) for item in corrected_branches] == [21, 31]
    assert abs(corrected["observation"]["dbh_cm"] - math.sqrt(21**2 + 31**2)) < 0.001


def test_inventory_import_keeps_direct_gps_plot_rows_editable(world, inventory):
    client, survey = inventory["client"], inventory["surveys"][0]
    source = "plot,tag,species,longitude,latitude,dbh_cm\nPLOT-GPS,GPS-01,Shorea sp.,110.287,-7.886,24\n"
    staged = ok(client.post(
        "/api/imports/preview",
        data={"site_id": "site", "survey_id": survey["id"]},
        files={"file": ("gps.csv", source, "text/csv")},
    ))
    assert not staged["errors"] and staged["preview"][0]["plot"]["longitude"] is None
    result = ok(client.post(f'/api/imports/{staged["id"]}/commit'))
    record = result["plot_record_ids"][0]
    detail = ok(client.get(f'/api/fieldwork/surveys/{survey["id"]}'))
    plot = next(item for item in detail["plots"] if item["code"] == "PLOT-GPS")
    assert plot["warnings"] and plot["summary"]["trees_without_plot_position"] == 1
    row = plot["trees"][0]
    assert row["x_m"] is None and row["y_m"] is None
    edited = ok(client.patch(f'/api/fieldwork/plot-trees/{record}', json={
        "revision": row["revision"], "reason": "Koreksi pengukuran", "dbh_cm": 25,
    }))
    assert edited["observation"]["dbh_cm"] == 25



def test_inventory_import_rejects_conflicting_plot_orientation(world, inventory):
    client, survey = inventory["client"], inventory["surveys"][0]
    source = (
        "plot,tag,species,longitude,latitude,dbh_cm,plot_bearing_deg\n"
        "PLOT-ORIENT,TREE-01,Shorea sp.,110.287,-7.886,24,90\n"
        "PLOT-ORIENT,TREE-02,Gonystylus sp.,110.288,-7.887,25,180\n"
    )
    staged = ok(client.post(
        "/api/imports/preview",
        data={"site_id": "site", "survey_id": survey["id"]},
        files={"file": ("orientation.csv", source, "text/csv")},
    ))
    assert staged["valid_rows"] == 0
    assert len(staged["errors"]) == 2
    assert all("arah sumbu" in error["message"].lower() for error in staged["errors"])


def test_inventory_import_rejects_duplicate_stem_identifier(world, inventory):
    client, survey = inventory["client"], inventory["surveys"][0]
    source = (
        "plot,tag,species,stem_no,dbh_cm,longitude,latitude\n"
        "PLOT-STEM,TREE-01,Shorea sp.,1,20,110.287,-7.886\n"
        "PLOT-STEM,TREE-01,Shorea sp.,1,30,110.287,-7.886\n"
    )
    staged = ok(client.post(
        "/api/imports/preview",
        data={"site_id": "site", "survey_id": survey["id"]},
        files={"file": ("duplicate-stem.csv", source, "text/csv")},
    ))
    assert staged["valid_rows"] == 0
    assert len(staged["errors"]) == 2
    assert all("nomor batang yang sama" in error["message"].lower() for error in staged["errors"])


def test_import_into_new_survey_remeasures_existing_trees(world, inventory):
    client, (june, october) = inventory["client"], inventory["surveys"]
    def preview(survey, source):
        return ok(client.post('/api/imports/preview', data={"site_id": "site", "survey_id": survey["id"]}, files={"file": ("trees.csv", source, "text/csv")}))

    # First inventory: one tag already carries its plot, one older-style tag
    # was stored without the plot prefix.
    first = preview(june, "plot,tag,longitude,latitude,dbh_cm,height_m\n13,13-P1 (1),110.2861,-7.8851,14.4,3.01\n13,P6 (3),110.2861,-7.8851,6.5,3.6\n")
    assert (first["new_trees_count"], first["remeasure_count"], first["errors"]) == (2, 0, [])
    ok(client.post(f'/api/imports/{first["id"]}/commit'))

    # The next survey re-measures both trees (tags now always plot-prefixed)
    # and adds one new tree.
    source = "plot,tag,longitude,latitude,dbh_cm,height_m\n13,13-P1 (1),110.2861,-7.8851,15.1,3.2\n13,13-P6 (3),110.2861,-7.8851,7.0,3.7\n13,13-P7,110.2862,-7.8852,9.0,2.5\n"
    staged = preview(october, source)
    assert not staged["errors"]
    assert (staged["new_trees_count"], staged["remeasure_count"]) == (1, 2)
    kinds = {row["tree"]["tag"]: row["kind"] for row in staged["preview"]}
    assert kinds == {"13-P1 (1)": "remeasure", "P6 (3)": "remeasure", "13-P7": "new"}

    committed = ok(client.post(f'/api/imports/{staged["id"]}/commit'))
    assert (committed["trees_created"], committed["trees_remeasured"], committed["observations_created"]) == (1, 2, 3)
    trees = {tree["tag"]: tree for tree in ok(client.get('/api/trees?site_id=site'))}
    assert set(trees) == {"TEST-001", "13-P1 (1)", "P6 (3)", "13-P7"}
    legacy = ok(client.get(f'/api/trees/{trees["P6 (3)"]["id"]}'))
    assert sorted(o["dbh_cm"] for o in legacy["observations"]) == [6.5, 7.0]

    # A second file for the same survey cannot silently add a duplicate measurement.
    again = preview(october, "plot,tag,longitude,latitude,dbh_cm\n13,13-P1 (1),110.2861,-7.8851,15.3\n")
    assert again["valid_rows"] == 0 and "sudah punya pengukuran" in again["errors"][0]["message"]

    # A tag that belongs to another plot is reported instead of re-measuring the wrong tree.
    wrong_plot = preview(june, "plot,tag,longitude,latitude,dbh_cm\n9,13-P7,110.2861,-7.8851,9.5\n")
    assert "plot 13" in wrong_plot["errors"][0]["message"]

    # Deleting the import removes its new tree and its re-measurements only.
    deleted = ok(client.delete(f'/api/imports/{staged["id"]}'))
    assert (deleted["trees_deleted"], deleted["observations_deleted"]) == (1, 3)
    trees = {tree["tag"] for tree in ok(client.get('/api/trees?site_id=site'))}
    assert trees == {"TEST-001", "13-P1 (1)", "P6 (3)"}
    legacy = ok(client.get(f'/api/trees/{legacy["id"]}'))
    assert [o["dbh_cm"] for o in legacy["observations"]] == [6.5]


def test_uncommitted_preview_is_revalidated(world, inventory):
    client, survey = inventory["client"], inventory["surveys"][1]
    source = "tag,longitude,latitude,dbh_cm\nTEST-001,110.285,-7.885,30\n"
    blocked = ok(client.post('/api/imports/preview', data={"site_id": "site", "survey_id": survey["id"]}, files={"file": ("t.csv", source, "text/csv")}))
    assert blocked["errors"]  # TEST-001 already measured in this survey
    other = inventory["surveys"][0]
    # Same bytes into the same survey are checked again, not replayed from cache.
    again = ok(client.post('/api/imports/preview', data={"site_id": "site", "survey_id": survey["id"]}, files={"file": ("t.csv", source, "text/csv")}))
    assert again["id"] != blocked["id"] and again["errors"]
    assert other["id"] != survey["id"]
