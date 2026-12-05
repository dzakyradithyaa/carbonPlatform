import math
from datetime import date

import pytest

from app.forecast import add_years, choose_provisional_rate, fit_trend, predict, t_critical


# ---------------------------------------------------------------- algoritma (tanpa database)

def test_linear_trend_recovers_exact_growth_and_has_no_interval_with_two_points():
    fit = fit_trend([(0.0, 20.0), (2.0, 24.0)], "linear")
    assert fit["slope"] == pytest.approx(2.0)
    assert fit["sigma"] is None and fit["r2"] is None
    dbh, low, high = predict(fit, 5.0)
    assert dbh == pytest.approx(30.0)
    assert low is None and high is None


def test_linear_trend_interval_uses_t_distribution_with_three_or_more_points():
    points = [(0.0, 20.0), (1.0, 22.5), (2.0, 23.5), (3.0, 26.0)]
    fit = fit_trend(points, "linear")
    assert fit["dof"] == 2 and fit["sigma"] > 0 and 0 < fit["r2"] < 1
    dbh, low, high = predict(fit, 6.0)
    assert low < dbh < high
    margin = t_critical(2) * fit["sigma"] * math.sqrt(1 + 1 / 4 + (6.0 - 1.5) ** 2 / fit["sxx"])
    assert high - dbh == pytest.approx(margin)


def test_exponential_trend_keeps_constant_relative_growth():
    fit = fit_trend([(0.0, 10.0), (1.0, 11.0), (2.0, 12.1)], "exponential")
    assert math.exp(fit["slope"]) == pytest.approx(1.1)
    dbh, low, high = predict(fit, 3.0)
    assert dbh == pytest.approx(13.31)
    assert low == pytest.approx(dbh) and high == pytest.approx(dbh)  # residu nol


def test_trend_rejects_same_day_or_non_positive_measurements():
    assert fit_trend([(1.0, 20.0), (1.0, 21.0)], "linear") is None
    assert fit_trend([(0.0, 20.0)], "linear") is None
    assert fit_trend([(0.0, 0.0), (1.0, 2.0)], "exponential") is None


def test_negative_linear_forecast_is_not_reported_as_a_diameter():
    fit = fit_trend([(0.0, 10.0), (1.0, 5.0)], "linear")
    assert predict(fit, 3.0)[0] is None


def test_add_years_handles_leap_day():
    assert add_years(date(2028, 2, 29), 1) == date(2029, 2, 28)


# ---------------------------------------------------------------- API (PostGIS sementara)

def test_forecast_endpoint_per_tree_with_carbon_model(inventory):
    from conftest import ok
    client, tree = inventory["client"], inventory["tree"]
    model = ok(client.post('/api/carbon/models', json={
        "site_id": "site", "name": "Alometrik kuadrat Nyamplung", "version": "forecast-test",
        "family": "nyamplung_quadratic",
        "parameters": {"circumference_divisor": 3.14, "quadratic_a": 0.4172, "quadratic_b": -1.3433, "quadratic_c": 2.3498},
        "species": ["Calophyllum inophyllum"],
        "reference": "Persamaan uji: C = 0.4172 D^2 - 1.3433 D + 2.3498."}), 201)
    ok(client.post(f'/api/carbon/models/{model["id"]}/review', json={"status": "approved", "reason": "Fixture uji prakiraan"}))

    result = ok(client.get('/api/forecast/trees', params={"site_id": "site", "horizon_years": 3}))
    assert result["reference_date"] == "2026-10-15"
    assert result["targets"] == ["2027-10-15", "2028-10-15", "2029-10-15"]
    assert result["model"]["id"] == model["id"]
    row = next(r for r in result["trees"] if r["tree_id"] == tree["id"])
    assert row["status"] == "ok"
    # DBH 20 → 22 cm dalam 122 hari: laju linier ≈ 6 cm/tahun.
    expected_rate = 2 / (122 / 365.25)
    assert row["fit"]["dbh_growth_cm_per_year"] == pytest.approx(expected_rate)
    first = row["forecast"][0]
    expected_dbh = 22 + expected_rate * 1.0
    assert first["dbh_cm"] == pytest.approx(expected_dbh, rel=1e-3)
    assert first["carbon_kg"] == pytest.approx(0.4172 * first["dbh_cm"] ** 2 - 1.3433 * first["dbh_cm"] + 2.3498)
    # Setiap pengukuran terukur punya karbonnya sendiri, bukan hanya yang terakhir.
    quadratic = lambda d: 0.4172 * d ** 2 - 1.3433 * d + 2.3498
    assert [h["dbh_cm"] for h in row["history"]] == [20, 22]
    assert [h["carbon_kg"] for h in row["history"]] == pytest.approx([quadratic(20), quadratic(22)])
    assert row["history"][-1]["carbon_kg"] == pytest.approx(row["current"]["carbon_kg"])
    assert first["dbh_low"] is None  # dua titik: interval belum tersedia
    assert any("Hanya 2 pengukuran" in flag for flag in row["flags"])
    assert result["summary"]["trees_in_carbon_total"] == 1
    assert result["summary"]["carbon_series"][-1]["carbon_kg"] == pytest.approx(row["forecast"][-1]["carbon_kg"])

    single = ok(client.get('/api/forecast/trees', params={"site_id": "site", "tree_id": tree["id"], "method": "exponential"}))
    assert len(single["trees"]) == 1 and single["method"] == "exponential"


def test_forecast_requires_two_approved_measurements_and_site_access(world, inventory):
    from conftest import ok
    client, survey = inventory["client"], inventory["surveys"][0]
    lone = ok(client.post('/api/trees', json={"site_id": "site", "survey_id": survey["id"], "tag": "TEST-LONE",
                                              "longitude": 110.2851, "latitude": -7.8851}), 201)
    ok(client.post(f'/api/trees/{lone["id"]}/observations', json={
        "survey_id": survey["id"], "observed_at": survey["acquired_at"], "dbh_cm": 15, "condition": "alive"}), 201)
    result = ok(client.get('/api/forecast/trees', params={"site_id": "site"}))
    row = next(r for r in result["trees"] if r["tree_id"] == lone["id"])
    assert row["status"] == "insufficient_history" and row["forecast"] == []
    assert result["model"] is None  # belum ada model karbon disetujui
    assert all(p["carbon_kg"] is None for r in result["trees"] for p in r["forecast"])

    outsider = world["client"]("outsider")
    assert outsider.get('/api/forecast/trees', params={"site_id": "site"}).status_code in {403, 404}


# ---------------------------------------------------------------- prakiraan sementara

def test_provisional_rate_selection_prefers_site_average_only_with_enough_trees():
    assert choose_provisional_rate("off", 2.0, 10, 1.0) is None
    assert choose_provisional_rate("auto", 2.0, 3, 1.0)["source"] == "site"
    assert choose_provisional_rate("auto", 2.0, 2, 1.0)["source"] == "reference"
    assert choose_provisional_rate("auto", 2.0, 2, None)["source"] == "site"
    assert choose_provisional_rate("auto", None, 0, None)["rate"] is None
    assert choose_provisional_rate("site", None, 0, 1.0)["rate"] is None
    assert choose_provisional_rate("reference", 2.0, 5, None)["rate"] is None
    assert choose_provisional_rate("reference", 2.0, 5, 1.3)["rate"] == 1.3


def _single_measurement_tree(client, survey):
    from conftest import ok
    tree = ok(client.post('/api/trees', json={"site_id": "site", "survey_id": survey["id"], "tag": "TEST-SINGLE",
                                              "longitude": 110.2852, "latitude": -7.8852}), 201)
    row = ok(client.post(f'/api/trees/{tree["id"]}/observations', json={
        "survey_id": survey["id"], "observed_at": survey["acquired_at"], "dbh_cm": 15, "condition": "alive"}), 201)
    ok(client.post(f'/api/observations/{row["id"]}/review', json={
        "status": "approved", "reason": "Fixture satu pengukuran", "revision": row["revision"]}))
    return tree


def test_single_measurement_tree_gets_provisional_forecast_from_reference_rate(inventory):
    from conftest import ok
    client, survey = inventory["client"], inventory["surveys"][1]  # 2026-10-15
    single = _single_measurement_tree(client, survey)
    result = ok(client.get('/api/forecast/trees', params={
        "site_id": "site", "horizon_years": 2, "provisional": "reference", "reference_growth_cm_per_year": 1.5}))
    row = next(r for r in result["trees"] if r["tree_id"] == single["id"])
    assert row["status"] == "provisional" and row["fit"]["source"] == "reference"
    assert [p["dbh_cm"] for p in row["forecast"]] == pytest.approx([15 + 1.5 * 365 / 365.25, 15 + 1.5 * 731 / 365.25])
    assert all(p["dbh_low"] is None for p in row["forecast"])
    assert any("Prakiraan sementara" in flag for flag in row["flags"])
    # Pohon dengan dua pengukuran tetap memakai trennya sendiri.
    trend = next(r for r in result["trees"] if r["tree_id"] == inventory["tree"]["id"])
    assert trend["status"] == "ok"
    assert result["summary"]["trees_provisional"] == 1
    assert result["provisional"]["source"] == "reference"


def test_provisional_forecast_can_use_site_average_and_auto_waits_for_enough_trees(inventory):
    from conftest import ok
    client, survey = inventory["client"], inventory["surveys"][1]
    single = _single_measurement_tree(client, survey)
    site = ok(client.get('/api/forecast/trees', params={"site_id": "site", "provisional": "site", "tree_id": single["id"]}))
    row = site["trees"][0]
    expected_rate = 2 / (122 / 365.25)  # TEST-001: 20 → 22 cm dalam 122 hari
    assert row["status"] == "provisional" and row["fit"]["dbh_growth_cm_per_year"] == pytest.approx(expected_rate)
    assert site["provisional"]["site_trees"] == 1

    # Mode otomatis: dengan < 3 pohon acuan, nilai referensi didahulukan; tanpa referensi
    # rata-rata kawasan tetap dipakai dan jumlah pohon acuannya dilaporkan.
    auto_ref = ok(client.get('/api/forecast/trees', params={"site_id": "site", "tree_id": single["id"],
                                                            "reference_growth_cm_per_year": 1.0}))
    assert auto_ref["trees"][0]["fit"]["source"] == "reference"
    auto = ok(client.get('/api/forecast/trees', params={"site_id": "site", "tree_id": single["id"]}))
    assert auto["trees"][0]["fit"]["source"] == "site" and auto["provisional"]["site_trees"] == 1
    off = ok(client.get('/api/forecast/trees', params={"site_id": "site", "provisional": "off",
                                                       "reference_growth_cm_per_year": 1.0, "tree_id": single["id"]}))
    assert off["trees"][0]["status"] == "insufficient_history"
