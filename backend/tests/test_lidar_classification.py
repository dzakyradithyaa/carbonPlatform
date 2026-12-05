"""Categorical preview correctness against complete source-point membership."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import os
from threading import Event

import numpy as np
import pytest

from app.lidar import Registration, Scan
from app.lidar_classification import class_entry, classification_display, parse_classes
from app.lidar_index import build_index
from app.lidar_preview_cache import PreviewSelection, PreviewSelectionCache, sample_matching_blocks
from conftest import ok
from test_lidar import upload


@pytest.fixture
def classified_client(world):
    client = world["client"]()
    survey = ok(client.post("/api/surveys", json={"site_id": "site", "name": "Classification fixture", "acquired_at": "2026-06-15"}), 201)
    return client, survey


def csv_points(xyz, codes):
    rows = ["x,y,z,classification"]
    rows.extend(",".join([*(str(value) for value in point), "" if code is None else str(code)]) for point, code in zip(xyz, codes))
    return ("\n".join(rows) + "\n").encode()


def test_stable_classification_colors_across_pages_regions_and_budgets(classified_client):
    client, survey = classified_client
    codes = [2, 5, 2, 14, 5, 42, 42, None, 2.5, -1, 256]
    xyz = np.column_stack((np.arange(len(codes)), np.zeros(len(codes)), np.zeros(len(codes))))
    scan = upload(client, survey, csv_points(xyz, codes))
    endpoint = f'/api/scans/{scan["id"]}/points'
    overview = ok(client.get(endpoint, params={"color_by": "classification", "budget": 100}))
    colors = np.asarray(overview["colors"]).reshape(-1, 3)
    assert overview["classifications"] == [2, 5, 2, 14, 5, 42, 42, None, None, None, None]
    for row, code in zip(colors, overview["classifications"]):
        assert row.tolist() == class_entry(code)["color"]
    legend = {entry["code"]: entry for entry in overview["classification_legend"]}
    assert set(range(19)) <= legend.keys()
    assert legend[42]["label"] == "Class 42 (unmapped)"
    assert None in legend
    for params in (
        {"limit": 2, "offset": 2},
        {"bounds": "2,0,0,5,0,0"},
        {"bounds": "5,0,0,6,0,0", "budget": 500_000},
    ):
        preview = ok(client.get(endpoint, params={"color_by": "classification", **params}))
        for point_id, color in zip(preview["point_indices"], np.asarray(preview["colors"]).reshape(-1, 3)):
            assert color.tolist() == colors[point_id].tolist()
    # Codes accompany other rendering modes too, rather than being inferred from RGB.
    assert ok(client.get(endpoint, params={"color_by": "elevation"}))["classifications"] == overview["classifications"]


def test_rare_classes_are_filtered_before_sampling_and_paging(classified_client):
    client, survey = classified_client
    codes = np.full(1001, 2)
    codes[[1, 501, 997]] = 15
    xyz = np.column_stack((np.arange(len(codes)), np.zeros(len(codes)), np.zeros(len(codes))))
    scan = upload(client, survey, csv_points(xyz, codes))
    endpoint = f'/api/scans/{scan["id"]}/points'
    overview = ok(client.get(endpoint, params={"budget": 100}))
    assert 15 not in overview["classifications"]
    first = ok(client.get(endpoint, params={"budget": 100, "limit": 2, "classes": "15,015", "color_by": "classification"}))
    assert first["point_indices"] == [1, 501]
    assert first["classifications"] == [15, 15]
    assert first["total"] == 1001 and first["matched_total"] == first["sample_total"] == 3
    assert first["next_offset"] == 2 and not first["is_decimated"]
    last = ok(client.get(endpoint, params={"budget": 100, "limit": 2, "offset": 2, "classes": "15"}))
    assert last["point_indices"] == [997] and last["next_offset"] is None
    cropped = ok(client.get(endpoint, params={"classes": "15", "bounds": "400,0,0,600,0,0"}))
    assert cropped["matched_total"] == 1 and cropped["point_indices"] == [501]
    assert client.get(f'/api/scans/{scan["id"]}/file').content == csv_points(xyz, codes)


def test_point_budget_accepts_up_to_two_million(classified_client):
    client, survey = classified_client
    scan = upload(client, survey, csv_points(np.zeros((3, 3)), [2, 2, 2]))
    endpoint = f'/api/scans/{scan["id"]}/points'
    for budget in (1_000_000, 2_000_000):
        preview = ok(client.get(endpoint, params={"budget": budget}))
        assert preview["sample_total"] == 3 and preview["next_offset"] is None
    assert client.get(endpoint, params={"budget": 2_000_001}).status_code == 422


def test_empty_unknown_invalid_filters_and_missing_attribute(classified_client):
    client, survey = classified_client
    scan = upload(client, survey, b"x,y,z,classification\n0,0,0,2\n1,1,1,5\n2,2,2,\n")
    endpoint = f'/api/scans/{scan["id"]}/points'
    assert ok(client.get(endpoint))["matched_total"] == 3
    for selection in ("", "255"):
        preview = ok(client.get(endpoint, params={"classes": selection, "color_by": "classification"}))
        for key in ("positions", "colors", "point_indices", "classifications"):
            assert preview[key] == []
        assert preview["matched_total"] == preview["sample_total"] == 0
        assert preview["next_offset"] is None
    for malformed in ("2.0", "2.5", "-1", "256", "2,,5", "2,", "nan", "Infinity", "ground", "+2"):
        response = client.get(endpoint, params={"classes": malformed})
        assert response.status_code == 422, (malformed, response.text)
    missing = upload(client, survey)
    missing_endpoint = f'/api/scans/{missing["id"]}/points'
    for selection in ("", "2"):
        assert client.get(missing_endpoint, params={"classes": selection}).status_code == 422
    assert client.get(missing_endpoint, params={"color_by": "classification"}).status_code == 422
    assert ok(client.get(missing_endpoint))["classifications"] == [None] * 4


def test_indexed_filtered_region_preserves_exact_source_ids_and_registration(world, classified_client):
    client, survey = classified_client
    rng = np.random.default_rng(63)
    xyz = rng.uniform([-10, -20, 0], [10, 20, 30], size=(1500, 3))
    codes = rng.choice([2, 3, 5, 14], size=len(xyz))
    source = csv_points(xyz, codes)
    scan = upload(client, survey, source)
    endpoint = f'/api/scans/{scan["id"]}/points'
    matrix = [0, -1, 0, 100, 1, 0, 0, 200, 0, 0, 1, 50, 0, 0, 0, 1]
    world_xyz = xyz @ np.asarray(matrix).reshape(4, 4)[:3, :3].T + np.array([100, 200, 50])
    crop = np.array([92, 193, 52, 109, 208, 78])
    expected = np.flatnonzero(np.all((world_xyz >= crop[:3]) & (world_xyz <= crop[3:]), axis=1) & np.isin(codes, [5, 14]))
    with world["db"]() as db:
        record = db.get(Scan, scan["id"])
        record.registration_version = 1
        db.add(Registration(scan_id=record.id, version=1, target_crs="EPSG:32749", matrix=matrix, already_applied=False, evidence={"fixture": True}, fit_rms_m=0, operator_id="researcher"))
        db.commit()
    params = {"classes": "5,14", "bounds": ",".join(map(str, crop)), "color_by": "classification", "registration_version": 1}
    unindexed = ok(client.get(endpoint, params=params))
    with world["db"]() as db:
        record = db.get(Scan, scan["id"])
        directory = Path(record.analysis_path).parent / "test-classification-index"
        build_index(record.analysis_path, record.point_count, record.bounds, directory, leaf_size=73)
        record.manifest = {**record.manifest, "spatial_index": {"directory": directory.name}}
        db.commit()
    indexed = ok(client.get(endpoint, params=params))
    assert len(expected) > 50
    assert sorted(indexed["point_indices"]) == sorted(unindexed["point_indices"]) == expected.tolist()
    assert indexed["matched_total"] == len(expected)
    assert indexed["registration_version"] == 1 and indexed["coordinate_state"] == "referenced"
    reconstructed = np.asarray(indexed["positions"]).reshape(-1, 3) + indexed["origin"]
    np.testing.assert_allclose(reconstructed, world_xyz[indexed["point_indices"]])
    assert indexed["classifications"] == codes[indexed["point_indices"]].tolist()
    historical = ok(client.get(endpoint, params={"classes": "5,14", "registration_version": 0}))
    assert historical["registration_version"] == 0 and historical["coordinate_state"] == "local"
    assert sorted(historical["point_indices"]) == np.flatnonzero(np.isin(codes, [5, 14])).tolist()
    assert client.get(f'/api/scans/{scan["id"]}/file').content == source


def test_palette_and_filter_helpers_handle_invalid_and_unmapped_values():
    values = np.array([2, 255, np.nan, np.inf, -np.inf, 2.5, -1, 256])
    codes, colors, legend = classification_display(values)
    assert codes == [2, 255, None, None, None, None, None, None]
    assert np.isfinite(colors).all()
    assert colors[1].tolist() == class_entry(255)["color"]
    assert any(entry["code"] == 255 for entry in legend)
    assert parse_classes(None) is None
    assert parse_classes("") == ()
    assert parse_classes(" 5, 2, 5 ") == (2, 5)


def test_preview_cache_reuses_pages_and_invalidates_changed_query_or_source(world, classified_client, monkeypatch):
    from app import lidar

    client, survey = classified_client
    codes = np.where(np.arange(300) % 2 == 0, 5, 2)
    xyz = np.column_stack((np.arange(len(codes)), np.zeros(len(codes)), np.zeros(len(codes))))
    scan = upload(client, survey, csv_points(xyz, codes))
    endpoint = f'/api/scans/{scan["id"]}/points'
    cache = PreviewSelectionCache()
    monkeypatch.setattr(lidar, "preview_selection_cache", cache)
    calls = {"builds": 0, "blocks": 0}
    def counted_selection(blocks, budget):
        calls["builds"] += 1
        def counted_blocks():
            for block in blocks():
                calls["blocks"] += 1
                yield block
        return sample_matching_blocks(counted_blocks, budget)
    monkeypatch.setattr(lidar, "sample_matching_blocks", counted_selection)
    params = {"classes": "5", "budget": 100, "limit": 20}
    first = ok(client.get(endpoint, params=params))
    assert calls == {"builds": 1, "blocks": 2}
    next_page = ok(client.get(endpoint, params={**params, "offset": 20, "limit": 30, "color_by": "classification"}))
    assert calls == {"builds": 1, "blocks": 2}
    assert not set(first["point_indices"]) & set(next_page["point_indices"])
    # Cached previews never grant access to a different site member.
    assert world["client"]("outsider").get(endpoint, params=params).status_code == 403
    assert calls["builds"] == 1
    for changed in ({"bounds": "0,0,0,200,0,0"}, {"classes": "2"}, {"budget": 101}):
        ok(client.get(endpoint, params={**params, **changed}))
    assert calls["builds"] == 4
    with world["db"]() as db:
        record = db.get(Scan, scan["id"])
        record.registration_version = 1
        db.add(Registration(scan_id=record.id, version=1, target_crs="EPSG:32749", matrix=[1, 0, 0, 10, 0, 1, 0, 20, 0, 0, 1, 30, 0, 0, 0, 1], already_applied=False, evidence={"fixture": True}, fit_rms_m=0, operator_id="researcher"))
        db.commit()
    assert ok(client.get(endpoint, params=params))["registration_version"] == 1
    assert calls["builds"] == 5
    ok(client.get(endpoint, params={**params, "registration_version": 0}))
    assert calls["builds"] == 5
    # Changing the fixture's analysis bytes (not any production asset) must miss
    # even if its recorded checksum has not yet changed.
    with world["db"]() as db:
        source = Path(db.get(Scan, scan["id"]).analysis_path)
    assert source.resolve().is_relative_to(world["assets"].resolve())
    previous_stat = source.stat()
    data = np.memmap(source, dtype="<f8", mode="r+", shape=(300, 10))
    data[0, 7] = 2
    data.flush()
    del data
    os.utime(source, ns=(previous_stat.st_atime_ns, previous_stat.st_mtime_ns + 1_000_000))
    changed = ok(client.get(endpoint, params=params))
    assert calls["builds"] == 6 and changed["matched_total"] == 149
    with world["db"]() as db:
        record = db.get(Scan, scan["id"])
        directory = source.parent / "cache-test-index"
        build_index(source, record.point_count, record.bounds, directory, leaf_size=30)
        record.manifest = {**record.manifest, "spatial_index": {"directory": directory.name}}
        db.commit()
    ok(client.get(endpoint, params=params))
    assert calls["builds"] == 7
    before = calls["blocks"]
    empty = ok(client.get(endpoint, params={**params, "classes": ""}))
    assert empty["matched_total"] == 0 and calls["blocks"] == before


def test_preview_cache_lru_ttl_memory_bound_and_immutable_ids():
    now = [0.0]
    cache = PreviewSelectionCache(max_entries=2, max_bytes=32, ttl_seconds=60, clock=lambda: now[0])
    builds = []
    def fetch(key, size=2):
        def build():
            builds.append(key)
            return PreviewSelection(1000, np.arange(size, dtype=np.int64))
        return cache.get_or_compute(key, build)
    first = fetch("a")
    with pytest.raises(ValueError):
        first.indices[0] = 10
    fetch("b")
    assert fetch("a") is first  # Touching a makes b the LRU victim.
    fetch("c")
    assert set(cache._entries) == {"a", "c"} and cache._bytes == 32
    fetch("b")
    assert builds == ["a", "b", "c", "b"]
    now[0] = 61
    fetch("b")
    assert builds[-2:] == ["b", "b"] and len(cache._entries) == 1
    fetch("large", size=5)
    fetch("large", size=5)
    assert builds[-2:] == ["large", "large"] and cache._bytes <= 32
    assert len(cache._entries) <= 2


def test_preview_cache_single_flight_does_not_block_other_keys():
    cache = PreviewSelectionCache()
    started, release = Event(), Event()
    calls = []
    def build():
        calls.append(1)
        started.set()
        assert release.wait(5), "Timed out waiting for test release"
        return PreviewSelection(3, np.arange(3, dtype=np.int64))
    with ThreadPoolExecutor(max_workers=3) as pool:
        first = pool.submit(cache.get_or_compute, "same", build)
        assert started.wait(5)
        second = pool.submit(cache.get_or_compute, "same", build)
        other = pool.submit(cache.get_or_compute, "other", lambda: PreviewSelection(0, np.empty(0, dtype=np.int64)))
        try:
            assert other.result(timeout=5).matched_count == 0
        finally:
            release.set()
        assert first.result(timeout=5) is second.result(timeout=5)
    assert calls == [1]
    with pytest.raises(RuntimeError, match="retryable"):
        cache.get_or_compute("failure", lambda: (_ for _ in ()).throw(RuntimeError("retryable")))
    recovered = cache.get_or_compute("failure", lambda: PreviewSelection(0, np.empty(0, dtype=np.int64)))
    assert recovered.matched_count == 0
