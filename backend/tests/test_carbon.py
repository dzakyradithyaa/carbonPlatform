import math
import pytest
from conftest import ok


@pytest.fixture
def carbon(inventory):
    client = inventory["client"]
    model = ok(client.post('/api/carbon/models', json={"site_id":"site", "name":"Test equation", "version":"1", "family":"power_dbh_height", "parameters":{"coefficient":0.1,"dbh_exponent":2,"height_exponent":1,"carbon_fraction":0.5,"relative_sd":0.1},"species":["Calophyllum inophyllum"],"reference":"Synthetic test equation with DBH in cm and height in m.","is_demo":True}),201)
    ok(client.post(f'/api/carbon/models/{model["id"]}/review', json={"status":"approved","reason":"Synthetic test fixture only"}))
    estimates=[]
    for survey in inventory["surveys"]:
        payload={"site_id":"site","survey_id":survey["id"],"model_id":model["id"],"idempotency_key":f'test-{survey["id"]}'}
        run=ok(client.post('/api/carbon/runs',json=payload),201)
        assert run["status"]=="completed" and len(run["estimate_ids"])==1
        assert ok(client.post('/api/carbon/runs',json=payload),201)["id"]==run["id"]
        estimates.append(ok(client.post(f'/api/carbon/estimates/{run["estimate_ids"][0]}/review',json={"status":"approved","reason":"Calculated reference fixture checked"})))
    baseline=ok(client.post('/api/carbon/baselines',json={"site_id":"site","survey_id":inventory["surveys"][0]["id"],"name":"Frozen baseline","model_id":model["id"]}),201)
    return {**inventory,"model":model,"estimates":estimates,"baseline":baseline}


def test_calculation_change_uncertainty_and_frozen_reports(carbon):
    client=carbon["client"]
    assert [e["carbon_kg"] for e in carbon["estimates"]] == pytest.approx([200,242])
    query={"site_id":"site","baseline_id":carbon["baseline"]["id"],"survey_id":carbon["surveys"][1]["id"]}
    comparison=ok(client.get('/api/carbon/compare',params=query))
    assert comparison["summary"]["delta_kg"]==pytest.approx(42)
    assert comparison["summary"]["delta_interval_95_kg"] is None
    assessed=ok(client.get('/api/carbon/compare',params={**query,"temporal_correlation":0,"assume_tree_independence":True}))
    assert assessed["summary"]["delta_stddev_kg"] == pytest.approx(math.sqrt(20**2+24.2**2))
    report=ok(client.post('/api/reports',json={**query,"name":"Immutable fixture report"}),201)
    paths={kind:f'/api/reports/{report["id"]}/download?format={kind}' for kind in ('pdf','csv','geojson')}
    original={kind:client.get(path).content for kind,path in paths.items()}
    assert original['pdf'].startswith(b'%PDF-')
    assert b'FeatureCollection' in original['geojson']
    observation=carbon["observations"][1]
    ok(client.post(f'/api/observations/{observation["id"]}/correct',json={"revision":observation["revision"],"reason":"Subsequent field correction","dbh_cm":24}),201)
    estimates=ok(client.get('/api/carbon/estimates',params={"site_id":"site","survey_id":query["survey_id"]}))
    assert estimates[0]["stale"]
    for kind in ('pdf','csv','geojson'):
        assert client.get(paths[kind]).content == original[kind]
    frozen=ok(client.get(f'/api/reports/{report["id"]}'))
    assert frozen['snapshot']['comparison']['summary']['delta_kg']==pytest.approx(42)
    assert ok(client.get('/api/carbon/baselines?site_id=site'))[0]["estimate_ids"] == carbon["baseline"]["estimate_ids"]


def test_missing_inputs_are_excluded_and_model_version_is_immutable(carbon):
    client=carbon["client"]
    ok(client.post('/api/trees',json={"site_id":"site","tag":"UNMEASURED","longitude":110.285,"latitude":-7.885}),201)
    payload={"site_id":"site","survey_id":carbon["surveys"][1]["id"],"model_id":carbon["model"]["id"],"idempotency_key":"new-with-missing"}
    run=ok(client.post('/api/carbon/runs',json=payload),201)
    assert run['status']=='completed_with_exclusions'
    assert len(run['estimate_ids'])==1 and len(run['diagnostics'])==1
    assert run['diagnostics'][0]['tree_tag']=='UNMEASURED'
    assert client.post(f'/api/carbon/models/{carbon["model"]["id"]}/review',json={"status":"changes_requested","reason":"Do not mutate approved model"}).status_code==409
    assert client.post('/api/carbon/runs',json={**payload,"survey_id":carbon["surveys"][0]["id"]}).status_code==409


def test_external_import_units_idempotency_and_historical_conditioning(carbon):
    client=carbon['client']
    tree,obs=carbon['tree'],carbon['observations'][1]
    payload={"site_id":"site","survey_id":obs['survey_id'],"model_id":carbon['model']['id'],"idempotency_key":"external-result-1", "records":[{"tree_id":tree['id'],"observation_id":obs['id'],"carbon_kg":240,"stddev_kg":24,"units":"kgC","pool":"aboveground_living_biomass","provenance":{"source":"External test pipeline 1","method_reference":"Synthetic equation test fixture","uncertainty_method":"Specified test SD"}}]}
    imported=ok(client.post('/api/carbon/estimates/import',json=payload),201)
    assert ok(client.post('/api/carbon/estimates/import',json=payload),201)['id']==imported['id']
    payload['records'][0]['carbon_kg']=241
    assert client.post('/api/carbon/estimates/import',json=payload).status_code==409
    payload['records'][0]['units']='tonnes'
    assert client.post('/api/carbon/estimates/import',json=payload).status_code==422
    condition={"estimate_id":carbon['estimates'][1]['id'],"prior_estimate_id":carbon['estimates'][0]['id'],"process_sd_kg_per_sqrt_year":10,"assume_independent_measurement_prior":True,"assumption_justification":"Independent errors assumed only for this synthetic mathematical test.","method_reference":"Scalar Gaussian update test fixture"}
    conditioned=ok(client.post('/api/carbon/condition',json=condition),201)
    assert 200 < conditioned['carbon_kg'] < 242 and conditioned['status']=='draft'
    assert conditioned['provenance']['historical_conditioning']['prior_estimate_id']==condition['prior_estimate_id']
    assert client.post('/api/carbon/condition',json={**condition,"estimate_id":conditioned['id']}).status_code==422
    assert client.post('/api/carbon/condition',json={**condition,"assume_independent_measurement_prior":False}).status_code==422


def test_scoped_comparison_and_corrected_survey_date(carbon):
    client=carbon['client']
    payload={'site_id':'site','baseline_id':carbon['baseline']['id'],'survey_id':carbon['surveys'][1]['id'],'selected_tree_ids':[]}
    empty=ok(client.post('/api/carbon/compare',json=payload))
    assert empty['summary']['eligible_trees']==0 and empty['summary']['delta_kg'] is None
    assert client.post('/api/reports',json={**payload,'name':'Empty selection'}).status_code==422
    chosen=ok(client.post('/api/carbon/compare',json={**payload,'selected_tree_ids':[carbon['tree']['id']]}))
    assert chosen['summary']['eligible_trees']==1
    survey=carbon['surveys'][1]
    ok(client.patch(f'/api/surveys/{survey["id"]}',json={'revision':survey['revision'],'acquired_at':'2026-10-16','reason':'Corrected field acquisition date'}))
    after=ok(client.get('/api/carbon/estimates',params={'site_id':'site','survey_id':survey['id']}))
    assert after[0]['stale'] and any('acquisition date' in reason for reason in after[0]['stale_reasons'])


def test_nyamplung_quadratic_template_matches_thesis_and_does_not_require_height(inventory):
    client = inventory["client"]
    survey = inventory["surveys"][0]
    tree = ok(client.post('/api/trees', json={
        "site_id": "site",
        "survey_id": survey["id"],
        "tag": "NYAM-QUADRATIC-01",
        "plot": "13",
        # Lokasi dan nama ilmiah boleh belum tersedia/berbeda dari label umum.
        # Pemilihan template model sudah dilakukan pada tingkat model.
        "species": "Nyamplung",
    }), 201)
    observation = ok(client.post(f'/api/trees/{tree["id"]}/observations', json={
        "survey_id": survey["id"],
        "observed_at": survey["acquired_at"],
        "dbh_cm": 20.0,
        "condition": "unknown",
        "measurement_method": "Keliling lapangan → DBH / 3.14",
    }), 201)
    # Tinggi tidak menjadi variabel persamaan Nyamplung yang tertulis pada skripsi.
    approved = ok(client.post(f'/api/observations/{observation["id"]}/review', json={
        "status": "approved",
        "reason": "DBH diverifikasi; tinggi bukan masukan persamaan Nyamplung.",
        "revision": observation["revision"],
    }))
    assert approved["status"] == "approved"

    model = ok(client.post('/api/carbon/models', json={
        "site_id": "site",
        "name": "Alometrik kuadrat Nyamplung",
        "version": "thesis-1.0",
        "family": "nyamplung_quadratic",
        "parameters": {
            "circumference_divisor": 3.14,
            "quadratic_a": 0.4172,
            "quadratic_b": -1.3433,
            "quadratic_c": 2.3498,
        },
        "species": ["Calophyllum inophyllum"],
        "reference": "Hasnah et al. (2025), https://doi.org/10.1080/21580103.2024.2438605. Skripsi: D=K/3.14; C=0.4172D^2-1.3433D+2.3498.",
    }), 201)
    ok(client.post(f'/api/carbon/models/{model["id"]}/review', json={
        "status": "approved",
        "reason": "Koefisien cocok dengan metode dalam skripsi.",
    }))

    run = ok(client.post('/api/carbon/runs', json={
        "site_id": "site",
        "survey_id": survey["id"],
        "model_id": model["id"],
        "idempotency_key": "nyamplung-thesis-formula-test",
    }), 201)
    estimates = ok(client.get('/api/carbon/estimates', params={
        "site_id": "site", "survey_id": survey["id"], "tree_id": tree["id"],
    }))
    result = next(row for row in estimates if row["run_id"] == run["id"])
    expected = 0.4172 * (20.0 ** 2) - 1.3433 * 20.0 + 2.3498
    assert result["carbon_kg"] == pytest.approx(expected)
    assert result["biomass_kg"] is None
    assert result["provenance"]["model"]["family"] == "nyamplung_quadratic"
    assert run["status"] in {"completed", "completed_with_exclusions"}
    assert not any(item["tree_tag"] == tree["tag"] for item in run["diagnostics"])
    assert result["id"] in run["estimate_ids"]
    # Model requirements must not claim species, height, condition, or GPS as
    # calculation inputs for this DBH-only equation.
    assert "species within applicability" not in result["provenance"]["model"]["requirements"]
    assert "height_m > 0" not in result["provenance"]["model"]["requirements"]


def test_batch_review_can_approve_one_plot_or_remaining_survey_observations(inventory):
    client = inventory["client"]
    survey = inventory["surveys"][0]
    created = []
    for tag, plot in (("BATCH-P1-A", "13"), ("BATCH-P1-B", "13"), ("BATCH-P2-A", "25")):
        tree = ok(client.post('/api/trees', json={
            "site_id": "site", "survey_id": survey["id"], "tag": tag,
            "plot": plot, "longitude": 110.496, "latitude": -7.950,
            "species": "Calophyllum inophyllum",
        }), 201)
        observation = ok(client.post(f'/api/trees/{tree["id"]}/observations', json={
            "survey_id": survey["id"], "observed_at": survey["acquired_at"],
            "dbh_cm": 18.5, "condition": "alive",
        }), 201)
        created.append((tree, observation))

    plot_one = [observation["id"] for tree, observation in created[:2]]
    reviewed_plot = ok(client.post('/api/observations/review-batch', json={
        "site_id": "site", "survey_id": survey["id"],
        "plot_code": "13", "observation_ids": plot_one,
        "reason": "Validasi Plot 13.",
    }))
    assert reviewed_plot["approved_count"] == 2
    remaining = created[2][1]
    remaining_tree = created[2][0]
    assert ok(client.get(f'/api/trees/{remaining_tree["id"]}', params={"survey_id": survey["id"]}))["observation"]["status"] == "draft"

    reviewed_all_remaining = ok(client.post('/api/observations/review-batch', json={
        "site_id": "site", "survey_id": survey["id"],
        "observation_ids": [remaining["id"]],
        "reason": "Validasi seluruh pengukuran yang tersisa.",
    }))
    assert reviewed_all_remaining["approved_count"] == 1


def test_delete_duplicate_estimates_keeps_baseline_inputs(carbon):
    client = carbon["client"]
    survey_id = carbon["surveys"][1]["id"]
    payload = {"site_id": "site", "survey_id": survey_id, "model_id": carbon["model"]["id"], "idempotency_key": "duplicate-run"}
    duplicate = ok(client.post('/api/carbon/runs', json=payload), 201)["estimate_ids"][0]
    listed = ok(client.get('/api/carbon/estimates', params={"site_id": "site", "survey_id": survey_id}))
    assert len(listed) == 2

    body = {"site_id": "site", "survey_id": survey_id, "estimate_ids": [duplicate]}
    assert client.post('/api/carbon/estimates/delete-batch', json={**body, "survey_id": carbon["surveys"][0]["id"]}).status_code == 422
    result = ok(client.post('/api/carbon/estimates/delete-batch', json=body))
    assert result["deleted_count"] == 1
    remaining = ok(client.get('/api/carbon/estimates', params={"site_id": "site", "survey_id": survey_id}))
    assert [e["id"] for e in remaining] == [carbon["estimates"][1]["id"]]
    runs = ok(client.get('/api/carbon/runs', params={"site_id": "site"}))
    assert all(duplicate not in run["estimate_ids"] for run in runs)
    assert client.post('/api/carbon/estimates/delete-batch', json=body).status_code == 422

    baseline_input = carbon["baseline"]["estimate_ids"][0]
    blocked = client.post('/api/carbon/estimates/delete-batch',
        json={"site_id": "site", "survey_id": carbon["surveys"][0]["id"], "estimate_ids": [baseline_input]})
    assert blocked.status_code == 409 and "baseline" in blocked.json()["detail"]
