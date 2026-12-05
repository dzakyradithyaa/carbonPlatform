import pytest
from fastapi import HTTPException

from app.carbon_service import interval_years
from conftest import ok


@pytest.mark.parametrize("date_fields", [{}, {"acquired_at": None}, {"acquired_at": ""}, {"acquired_at": "  "}])
def test_unknown_date_creates_inspection_draft_without_fabricated_date(world, date_fields):
    client = world["client"]()
    survey = ok(client.post("/api/surveys", json={"site_id": "site", "name": "Undated inspection", **date_fields}), 201)
    assert survey["acquired_at"] == ""
    assert survey["status"] == "draft"
    assert ok(client.get("/api/bootstrap"))["surveys"][0]["acquired_at"] == ""


def test_unknown_date_edit_and_approval_are_safe(world):
    client = world["client"]()
    survey = ok(client.post("/api/surveys", json={"site_id": "site", "name": "Inspection", "acquired_at": None}), 201)
    path = f'/api/surveys/{survey["id"]}'
    edited = ok(client.patch(path, json={"revision": survey["revision"], "notes": "Checked source header", "reason": "Metadata inspection"}))
    assert edited["acquired_at"] == ""
    rejected = client.patch(path, json={"revision": edited["revision"], "status": "approved", "reason": "Attempt undated approval"})
    assert rejected.status_code == 422 and "acquisition date" in rejected.json()["detail"]
    assert ok(client.get("/api/surveys?site_id=site"))[0]["revision"] == edited["revision"]
    approved = ok(client.patch(path, json={"revision": edited["revision"], "acquired_at": "2026-09-15", "status": "approved", "reason": "Verified field acquisition log"}))
    assert approved["acquired_at"] == "2026-09-15"
    assert approved["status"] == "approved"
    for missing in (None, ""):
        assert client.patch(path, json={"revision": approved["revision"], "acquired_at": missing, "reason": "Date evidence withdrawn"}).status_code == 422
    draft = ok(client.patch(path, json={"revision": approved["revision"], "acquired_at": None, "status": "draft", "reason": "Withdraw date and approval pending evidence"}))
    assert draft["acquired_at"] == "" and draft["status"] == "draft"


def test_invalid_date_is_not_accepted_as_unknown(world):
    client = world["client"]()
    for invalid in ("unknown", "2026-02-30", "2026-13-10"):
        assert client.post("/api/surveys", json={"site_id": "site", "name": "Invalid metadata", "acquired_at": invalid}).status_code == 422
    survey = ok(client.post("/api/surveys", json={"site_id": "site", "name": "Known date", "acquired_at": "2026-09-15"}), 201)
    path = f'/api/surveys/{survey["id"]}'
    assert client.patch(path, json={"revision": survey["revision"], "name": None, "reason": "Invalid required field"}).status_code == 422
    assert client.patch(path, json={"revision": survey["revision"], "acquired_at": "2026-02-30", "reason": "Invalid date correction"}).status_code == 422
    unchanged = ok(client.get("/api/surveys?site_id=site"))[0]
    assert unchanged["acquired_at"] == "2026-09-15" and unchanged["revision"] == survey["revision"]


@pytest.mark.parametrize("start,end", [("", "2026-09-15"), ("2026-09-15", ""), (None, "2026-09-15")])
def test_temporal_analysis_requires_known_dates(start, end):
    with pytest.raises(HTTPException) as error:
        interval_years(start, end)
    assert error.value.status_code == 422
    assert "acquisition dates" in error.value.detail


def test_mistaken_survey_can_be_deleted_with_its_setup(world):
    client = world["client"]("surveyor")
    survey = ok(client.post("/api/surveys", json={"site_id": "site", "name": "Salah buat", "acquired_at": "2026-09-15"}), 201)
    ok(client.post(f'/api/fieldwork/surveys/{survey["id"]}/apply-template'))
    assert world["client"]("viewer").delete(f'/api/surveys/{survey["id"]}').status_code == 403
    assert world["client"]("outsider").delete(f'/api/surveys/{survey["id"]}').status_code == 403
    assert ok(client.delete(f'/api/surveys/{survey["id"]}')) == {"ok": True, "id": survey["id"]}
    assert ok(client.get("/api/surveys?site_id=site")) == []
    assert client.get(f'/api/fieldwork/surveys/{survey["id"]}').status_code == 404
    assert client.delete(f'/api/surveys/{survey["id"]}').status_code == 404


def test_survey_with_measurements_is_not_deleted(world, inventory):
    client, survey = inventory["client"], inventory["surveys"][0]
    response = client.delete(f'/api/surveys/{survey["id"]}')
    assert response.status_code == 409
    assert response.json()["detail"]["dependents"]["pengukuran pohon"] == 1
    assert any(row["id"] == survey["id"] for row in ok(client.get("/api/surveys?site_id=site")))


def test_approved_survey_delete_requires_researcher(world):
    researcher, surveyor = world["client"](), world["client"]("surveyor")
    survey = ok(researcher.post("/api/surveys", json={"site_id": "site", "name": "Approved", "acquired_at": "2026-09-15"}), 201)
    ok(researcher.patch(f'/api/surveys/{survey["id"]}', json={"revision": survey["revision"], "status": "approved", "reason": "Verified"}))
    assert surveyor.delete(f'/api/surveys/{survey["id"]}').status_code == 403
    ok(researcher.delete(f'/api/surveys/{survey["id"]}'))
