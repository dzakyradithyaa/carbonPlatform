import math
from pyproj import Geod
from conftest import ok

GEOD = Geod(ellps="WGS84")


def new_survey(client, name="Survei karbon TNTP", acquired_at="2026-06-30"):
    return ok(client.post("/api/surveys", json={"site_id": "site", "name": name, "acquired_at": acquired_at}), 201)


def new_plot(client, survey, **extra):
    body = {"survey_id": survey["id"], "code": "T1", "coordinate_crs": "EPSG:32749", "coordinate_x": 589000, "coordinate_y": 9686800, "measured_on": "2026-07-01", **extra}
    return ok(client.post("/api/fieldwork/plots", json=body), 201)


def test_template_plans_seven_plots_once_and_protocol_is_versioned(world):
    client = world["client"]()
    survey = new_survey(client)
    first = ok(client.post(f'/api/fieldwork/surveys/{survey["id"]}/apply-template'))
    assert first["created_plots"] == [f"T{number}" for number in range(1, 8)]
    assert {plot["code"]: plot["planned_day"] for plot in first["plots"]} == {"T1": 2, "T2": 2, "T3": 3, "T4": 3, "T5": 3, "T6": 4, "T7": 4}
    assert all(plot["coordinate_crs"] == "EPSG:32749" and plot["longitude"] is None for plot in first["plots"])
    protocol = first["protocol"]
    assert protocol["period_start"] == "2026-06-30" and protocol["period_end"] == "2026-07-04" and len(protocol["team"]) == 5
    again = ok(client.post(f'/api/fieldwork/surveys/{survey["id"]}/apply-template'))
    assert again["created_plots"] == [] and len(again["plots"]) == 7
    body = {"name": protocol["name"], "team": protocol["team"], "schedule": protocol["schedule"], "equipment": {"bor_gambut": True, "range_finder": False}}
    saved = ok(client.put(f'/api/fieldwork/surveys/{survey["id"]}/protocol', json={**body, "revision": protocol["revision"]}))
    assert saved["equipment"] == {"bor_gambut": True, "range_finder": False} and saved["revision"] == protocol["revision"] + 1
    assert client.put(f'/api/fieldwork/surveys/{survey["id"]}/protocol', json={**body, "revision": protocol["revision"]}).status_code == 409
    assert client.put(f'/api/fieldwork/surveys/{survey["id"]}/protocol', json={**body, "revision": saved["revision"], "equipment": {"laser": True}}).status_code == 422
    assert world["client"]("viewer").post(f'/api/fieldwork/surveys/{survey["id"]}/apply-template').status_code == 403
    assert world["client"]("outsider").get(f'/api/fieldwork/surveys/{survey["id"]}').status_code == 403


def test_agb_tally_enforces_nested_plot_protocol_and_feeds_inventory(world):
    client = world["client"]()
    survey = new_survey(client)
    plot = new_plot(client, survey)
    assert 111.7 < plot["longitude"] < 111.9 and -2.9 < plot["latitude"] < -2.8
    assert any("km from the site centre" in warning for warning in plot["warnings"])
    url = f'/api/fieldwork/plots/{plot["id"]}/trees'
    row = ok(client.post(url, json={"species": "Shorea sp.", "circumference_cm": 94.25, "x_m": 10, "y_m": 5, "height_m": 18.5, "height_method": "clinometer"}), 201)
    assert row["tree"]["tag"] == "T1-001" and row["observation"]["dbh_cm"] == 30.0
    assert row["observation"]["measurement_method"] == "circumference_tape+clinometer"
    assert row["observation"]["status"] == "draft" and row["observation"]["observed_at"] == "2026-07-01"
    # Default bearing 90°: x runs east and y north from the GPS corner.
    azimuth, _, distance = GEOD.inv(plot["longitude"], plot["latitude"], row["tree"]["longitude"], row["tree"]["latitude"])
    assert abs(distance - math.hypot(10, 5)) < 0.01 and abs(azimuth - math.degrees(math.atan2(10, 5))) < 0.1

    assert client.post(url, json={"dbh_cm": 15, "x_m": 1, "y_m": 1}).status_code == 422
    assert "20 × 50" in client.post(url, json={"dbh_cm": 35, "x_m": 30, "y_m": 1}).json()["detail"]
    assert client.post(url, json={"dbh_cm": 25, "x_m": 5, "y_m": 25}).status_code == 422
    assert client.post(url, json={"x_m": 5, "y_m": 5}).status_code == 422
    assert client.post(url, json={"dbh_cm": 25, "circumference_cm": 100, "x_m": 5, "y_m": 5}).status_code == 422
    missing = ok(client.post(url, json={"x_m": 7, "y_m": 7, "condition": "dead", "missing_reason": "Batang patah, DBH tidak dapat diukur"}), 201)
    assert missing["observation"]["dbh_cm"] is None and missing["observation"]["measurement_method"] == "diameter_tape+not_measured"

    plot = ok(client.patch(f'/api/fieldwork/plots/{plot["id"]}', json={"revision": plot["revision"], "reason": "Pohon besar di luar 20 m", "large_plot_enabled": True}))
    assert client.post(url, json={"dbh_cm": 25, "x_m": 30, "y_m": 1}).status_code == 422
    ok(client.post(url, json={"tag": "TP-777", "species": "Dipterocarpus sp.", "dbh_cm": 45, "x_m": 30, "y_m": 12, "height_m": 25}), 201)
    ok(client.post(url, json={"dbh_cm": 22, "x_m": 3, "y_m": 3}), 201)
    detail = ok(client.get(f'/api/fieldwork/plots/{plot["id"]}'))
    summary = detail["summary"]
    assert (summary["trees"], summary["measured_trees"], summary["missing_dbh"]) == (4, 3, 1)
    assert (summary["trees_20_30"], summary["trees_30_plus"], summary["species"]) == (1, 2, 2)
    # DBH ≥ 30 cm expands from the 20 × 50 m plot (10/ha); 20–30 cm from 20 × 20 m (25/ha).
    assert summary["stems_per_ha"] == 45.0
    expected = 10 * math.pi * ((30 / 200) ** 2 + (45 / 200) ** 2) + 25 * math.pi * (22 / 200) ** 2
    assert abs(summary["basal_area_m2_ha"] - expected) < 0.002
    assert client.patch(f'/api/fieldwork/plots/{plot["id"]}', json={"revision": detail["revision"], "reason": "Undo", "large_plot_enabled": False}).status_code == 409

    trees = ok(client.get(f'/api/trees?site_id=site&survey_id={survey["id"]}'))
    assert sorted(tree["tag"] for tree in trees) == ["T1-001", "T1-002", "T1-004", "TP-777"]
    assert {tree["plot"] for tree in trees} == {"T1"}
    viewer, outsider = world["client"]("viewer"), world["client"]("outsider")
    assert viewer.post(url, json={"dbh_cm": 22, "x_m": 3, "y_m": 3}).status_code == 403
    assert outsider.get(f'/api/fieldwork/plots/{plot["id"]}').status_code == 403
    assert all(row["observation"] is None for row in ok(viewer.get(f'/api/fieldwork/plots/{plot["id"]}'))["trees"])


def test_tally_corrections_preserve_history_and_follow_plot_origin(world):
    client = world["client"]()
    survey = new_survey(client)
    plot = new_plot(client, survey)
    row = ok(client.post(f'/api/fieldwork/plots/{plot["id"]}/trees', json={"dbh_cm": 24, "x_m": 4, "y_m": 4, "height_m": 12}), 201)
    edited = ok(client.patch(f'/api/fieldwork/plot-trees/{row["id"]}', json={"revision": row["revision"], "reason": "Diukur ulang dengan pita", "dbh_cm": 25.5, "species": "Shorea balangeran"}))
    assert edited["observation"]["dbh_cm"] == 25.5 and edited["observation"]["supersedes_id"] == row["observation"]["id"]
    assert edited["tree"]["species"] == "Shorea balangeran" and edited["revision"] == row["revision"] + 1
    assert client.patch(f'/api/fieldwork/plot-trees/{row["id"]}', json={"revision": row["revision"], "reason": "Stale edit", "dbh_cm": 26}).status_code == 409
    assert client.patch(f'/api/fieldwork/plot-trees/{row["id"]}', json={"revision": edited["revision"], "reason": "Too small", "dbh_cm": 12}).status_code == 422
    assert len(ok(client.get(f'/api/trees/{row["tree"]["id"]}'))["observations"]) == 2

    detail = ok(client.get(f'/api/fieldwork/plots/{plot["id"]}'))
    moved = ok(client.patch(f'/api/fieldwork/plots/{plot["id"]}', json={"revision": detail["revision"], "reason": "Koreksi fix GPS", "coordinate_x": 589100}))
    current = moved["trees"][0]
    _, _, distance = GEOD.inv(edited["tree"]["longitude"], edited["tree"]["latitude"], current["tree"]["longitude"], current["tree"]["latitude"])
    assert abs(distance - 100) < 0.5
    dated = ok(client.get(f'/api/trees/{row["tree"]["id"]}?survey_id={survey["id"]}'))
    assert (dated["longitude"], dated["latitude"]) == (current["tree"]["longitude"], current["tree"]["latitude"])

    ok(client.post(f'/api/fieldwork/plot-trees/{row["id"]}/remove', json={"revision": current["revision"], "reason": "Entri ganda"}))
    assert ok(client.get("/api/trees?site_id=site")) == []
    assert ok(client.get(f'/api/fieldwork/plots/{plot["id"]}'))["summary"]["trees"] == 0
    assert client.delete(f'/api/fieldwork/plots/{plot["id"]}').status_code == 409
    empty = ok(client.post("/api/fieldwork/plots", json={"survey_id": survey["id"], "code": "T9"}), 201)
    assert empty["warnings"] and ok(client.delete(f'/api/fieldwork/plots/{empty["id"]}'))["ok"]


def test_agb_csv_import_previews_then_commits_and_remeasures_by_tag(world):
    client = world["client"]()
    june = new_survey(client)
    plot = new_plot(client, june)
    url = f'/api/fieldwork/plots/{plot["id"]}/trees/import'
    sheet = "NO;Nama Jenis;DBH (cm);x;y;Tinggi;Kondisi\n1;Shorea sp.;24,5;3;4;15;hidup\n2;Gonystylus sp.;21;6;18;12,5;hidup\n"
    preview = ok(client.post(url, files={"file": ("agb.csv", sheet, "text/csv")}))
    assert preview["valid_rows"] == 2 and not preview["errors"] and preview["preview"][0]["dbh_cm"] == 24.5
    assert ok(client.get(f'/api/fieldwork/plots/{plot["id"]}'))["summary"]["trees"] == 0
    rejected = client.post(url + "?dry_run=false", files={"file": ("agb.csv", sheet + "3;Ficus sp.;12;2;2;;\n", "text/csv")})
    assert rejected.status_code == 422 and rejected.json()["detail"]["errors"][0]["row"] == 4
    assert ok(client.get(f'/api/fieldwork/plots/{plot["id"]}'))["summary"]["trees"] == 0
    assert ok(client.post(url + "?dry_run=false", files={"file": ("agb.csv", sheet, "text/csv")}))["committed"]
    assert len(ok(client.get("/api/trees?site_id=site"))) == 2

    later = new_survey(client, "Pemantauan 2027", "2027-07-01")
    revisit = new_plot(client, later)
    remeasure = "tag,dbh_cm,x_m,y_m\nT1-001,25.1,3,4\n"
    staged = ok(client.post(f'/api/fieldwork/plots/{revisit["id"]}/trees/import', files={"file": ("agb.csv", remeasure, "text/csv")}))
    assert staged["preview"][0]["remeasured"] is True
    ok(client.post(f'/api/fieldwork/plots/{revisit["id"]}/trees/import?dry_run=false', files={"file": ("agb.csv", remeasure, "text/csv")}))
    assert len(ok(client.get("/api/trees?site_id=site"))) == 2
    tree = next(t for t in ok(client.get(f'/api/trees?site_id=site&survey_id={later["id"]}')) if t["tag"] == "T1-001")
    assert tree["observation"]["dbh_cm"] == 25.1
    export = client.get(f'/api/fieldwork/export?survey_id={june["id"]}&sheet=agb')
    assert export.status_code == 200 and "Gonystylus sp." in export.text


def test_soc_tally_derives_stock_when_lab_values_arrive(world):
    client = world["client"]()
    survey = new_survey(client)
    plot = new_plot(client, survey, soil_type="peat")
    url = f'/api/fieldwork/plots/{plot["id"]}/soil-samples'
    sample = ok(client.post(url, json={"photo_code": "IMG_0101", "depth_top_cm": 0, "depth_bottom_cm": 30}), 201)
    assert (sample["sample_code"], sample["soil_type"], sample["collected_on"]) == ("T1-S01", "peat", "2026-07-01")
    assert sample["soc_stock_mg_ha"] is None and not sample["lab_complete"]
    lab = ok(client.patch(f'/api/fieldwork/soil-samples/{sample["id"]}', json={"revision": sample["revision"], "reason": "Hasil laboratorium diterima", "bulk_density_g_cm3": 0.12, "organic_carbon_pct": 52.5}))
    assert lab["soc_stock_mg_ha"] == round(0.12 * 30 * 52.5, 3) and lab["lab_complete"]
    assert client.patch(f'/api/fieldwork/soil-samples/{sample["id"]}', json={"revision": lab["revision"], "reason": "Bad depth", "depth_bottom_cm": 0.5, "depth_top_cm": 10}).status_code == 422
    assert client.post(url, json={"sand_pct": 50, "silt_pct": 30, "clay_pct": 30}).status_code == 422
    assert client.post(url, json={"depth_top_cm": 30, "depth_bottom_cm": 10}).status_code == 422
    assert client.post(url, json={"sample_code": "T1-S01"}).status_code == 422

    sheet = "No;Kode Sampel;Kode Foto;Jenis Tanah;Kedalaman Atas (cm);Kedalaman Bawah (cm);Nilai BD;Nilai OC;Pasir;Liat;Debu\n1;T1-S02;IMG_2;gambut;30;60;0,15;48,2;;;\n2;T1-S03;IMG_3;mineral;0;20;1,1;2,5;40;35;25\n"
    preview = ok(client.post(url + "/import", files={"file": ("soc.csv", sheet, "text/csv")}))
    assert preview["valid_rows"] == 2 and not preview["errors"]
    assert (preview["preview"][0]["soil_type"], preview["preview"][0]["bulk_density_g_cm3"]) == ("peat", 0.15)
    rejected = client.post(url + "/import?dry_run=false", files={"file": ("soc.csv", sheet + "3;T1-S01;;;0;10;;;;;\n", "text/csv")})
    assert rejected.status_code == 422 and rejected.json()["detail"]["errors"][0]["row"] == 4
    ok(client.post(url + "/import?dry_run=false", files={"file": ("soc.csv", sheet, "text/csv")}))
    detail = ok(client.get(f'/api/fieldwork/plots/{plot["id"]}'))
    assert detail["summary"]["soil_samples"] == 3 and detail["summary"]["lab_pending"] == 0
    stocks = [s["soc_stock_mg_ha"] for s in detail["soil_samples"]]
    assert detail["summary"]["mean_soc_stock_mg_ha"] == round(sum(stocks) / 3, 2)
    removed = detail["soil_samples"][2]
    ok(client.post(f'/api/fieldwork/soil-samples/{removed["id"]}/remove', json={"revision": removed["revision"], "reason": "Sampel rusak saat pengiriman"}))
    assert ok(client.get(f'/api/fieldwork/plots/{plot["id"]}'))["summary"]["soil_samples"] == 2
    export = client.get(f'/api/fieldwork/export?survey_id={survey["id"]}&sheet=soc')
    assert export.status_code == 200 and "T1-S02" in export.text and "T1-S03" not in export.text
    assert "T1" in client.get(f'/api/fieldwork/export?survey_id={survey["id"]}&sheet=plots').text
