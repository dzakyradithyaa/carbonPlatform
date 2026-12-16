"""Site-authorized API for versioned carbon estimates and frozen reporting."""
from __future__ import annotations

import copy
import csv
import io
import json
import math
from typing import Literal
from xml.sax.saxutils import escape

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from .auth import current_user, ensure_site_access, require_reviewer
from .db import get_db
from .schemas import MAX_BATCH_ITEMS
from .models import AuditEvent, Observation, Site, Survey, Tree, User
from .carbon_models import CarbonBaseline, CarbonEstimate, CarbonModel, CarbonReport, CarbonRun
from .carbon_service import (active_approved, calculate, columns, compare, condition_estimate, create_baseline,
    digest, estimate_view, latest_observations, make_estimate, mark_estimates_stale, model_view, now,
    run_calculation, stale_context, stale_reasons, survey_for_site, uid, validate_model_values)

router = APIRouter(prefix="/api", tags=["carbon"])


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, str_strip_whitespace=True)


class ModelInput(Input):
    site_id: str
    name: str = Field(min_length=3, max_length=150)
    version: str = Field(min_length=1, max_length=50)
    family: Literal["nyamplung_quadratic", "power_dbh_height", "power_dbh", "external"]
    parameters: dict[str, float] = Field(default_factory=dict)
    species: list[str] = Field(min_length=1, max_length=100)
    applicability: dict[str, float] = Field(default_factory=dict)
    pool: str = Field(default="aboveground_living_biomass", min_length=3, max_length=100)
    reference: str = Field(min_length=10, max_length=10000)
    is_demo: bool = False

    @field_validator("applicability")
    @classmethod
    def bounds(cls, values):
        allowed = {"min_dbh_cm", "max_dbh_cm", "min_height_m", "max_height_m"}
        if values.keys() - allowed or any(not math.isfinite(v) or v <= 0 for v in values.values()):
            raise ValueError("Applicability supports positive min/max_dbh_cm and min/max_height_m only.")
        return values

    @field_validator("species")
    @classmethod
    def species_nonempty(cls, values):
        if any(not value.strip() for value in values):
            raise ValueError("Each species must have a name.")
        return values


class ReviewInput(Input):
    status: Literal["approved", "changes_requested"]
    reason: str = Field(min_length=3, max_length=2000)


class BatchEstimateReviewInput(Input):
    site_id: str
    survey_id: str
    estimate_ids: list[str] = Field(min_length=1, max_length=MAX_BATCH_ITEMS)
    reason: str = Field(default="Disetujui secara massal.", min_length=3, max_length=2000)

    @field_validator("estimate_ids")
    @classmethod
    def unique_estimate_ids(cls, values):
        if any(not value.strip() for value in values):
            raise ValueError("Estimate IDs cannot be blank.")
        if len(values) != len(set(values)):
            raise ValueError("Duplicate estimate IDs are not allowed.")
        return values


class BatchEstimateDeleteInput(Input):
    site_id: str
    survey_id: str
    estimate_ids: list[str] = Field(min_length=1, max_length=MAX_BATCH_ITEMS)
    reason: str = Field(default="Menghapus hasil perhitungan karbon duplikat.", min_length=3, max_length=2000)

    @field_validator("estimate_ids")
    @classmethod
    def unique_estimate_ids(cls, values):
        if any(not value.strip() for value in values):
            raise ValueError("Estimate IDs cannot be blank.")
        if len(values) != len(set(values)):
            raise ValueError("Duplicate estimate IDs are not allowed.")
        return values


class RunInput(Input):
    site_id: str
    survey_id: str
    model_id: str
    idempotency_key: str | None = Field(default=None, min_length=3, max_length=200)


class ImportRecord(Input):
    tree_id: str
    observation_id: str
    carbon_kg: float = Field(ge=0)
    biomass_kg: float | None = Field(default=None, ge=0)
    stddev_kg: float | None = Field(default=None, ge=0)
    units: Literal["kgC"]
    pool: str
    provenance: dict
    quality_flags: list[dict | str] = Field(default_factory=list)

    @field_validator("provenance")
    @classmethod
    def source_required(cls, value):
        if not isinstance(value.get("source"), str) or len(value["source"].strip()) < 3:
            raise ValueError("provenance.source must identify the scientific source file, run, or document.")
        if not isinstance(value.get("method_reference"), str) or len(value["method_reference"].strip()) < 5:
            raise ValueError("provenance.method_reference must identify the scientific method.")
        return value


class ImportInput(Input):
    site_id: str
    survey_id: str
    model_id: str
    idempotency_key: str = Field(min_length=3, max_length=200)
    records: list[ImportRecord] = Field(min_length=1, max_length=MAX_BATCH_ITEMS)


class BaselineInput(Input):
    site_id: str
    survey_id: str
    name: str = Field(min_length=3, max_length=150)
    model_id: str | None = None


class ReportInput(Input):
    site_id: str
    baseline_id: str
    survey_id: str
    name: str = Field(min_length=3, max_length=150)
    temporal_correlation: float | None = Field(default=None, ge=-1, le=1)
    assume_tree_independence: bool = False
    selected_tree_ids: list[str] | None = Field(default=None, max_length=MAX_BATCH_ITEMS)
    area: dict | None = None

    @field_validator("area")
    @classmethod
    def area_polygon(cls, value):
        if value is None:
            return value
        if value.get("type") not in {"Polygon", "MultiPolygon"}:
            raise ValueError("Report area must be a GeoJSON Polygon or MultiPolygon in longitude/latitude.")
        polygons = [value.get("coordinates")] if value["type"] == "Polygon" else value.get("coordinates")
        try:
            if not polygons:
                raise ValueError()
            for polygon in polygons:
                if not polygon:
                    raise ValueError()
                for ring in polygon:
                    if len(ring) < 4 or ring[0] != ring[-1]:
                        raise ValueError()
                    for x, y, *rest in ring:
                        if not math.isfinite(x) or not math.isfinite(y) or not -180 <= x <= 180 or not -90 <= y <= 90:
                            raise ValueError()
        except (TypeError, ValueError):
            raise ValueError("Report polygon requires closed rings and finite geographic coordinates.")
        return value


class ConditioningInput(Input):
    estimate_id: str
    prior_estimate_id: str
    process_sd_kg_per_sqrt_year: float = Field(ge=0)
    assume_independent_measurement_prior: bool
    assumption_justification: str = Field(min_length=20, max_length=5000)
    method_reference: str = Field(min_length=10, max_length=5000)


class ComparisonInput(Input):
    site_id: str
    baseline_id: str
    survey_id: str
    temporal_correlation: float | None = Field(default=None, ge=-1, le=1)
    assume_tree_independence: bool = False
    selected_tree_ids: list[str] | None = Field(default=None, max_length=MAX_BATCH_ITEMS)


def _get(db, model, record_id):
    record = db.get(model, record_id)
    if not record:
        raise HTTPException(404, "Record not found.")
    return record


def _audit(db, user, site_id, action, after, reason, before=None, tree_id=None):
    db.add(AuditEvent(id=uid("audit"), site_id=site_id, tree_id=tree_id, actor_id=user.id,
        action=action, before=before, after=after, reason=reason, created_at=now()))


@router.get("/carbon/capabilities")
def capabilities(user=Depends(current_user)):
    return {"registered_equations": ["power_dbh", "power_dbh_height"], "external_estimate_import": True,
        "historical_conditioning": {"method": "gaussian_prior_update_v1", "status": "configurable_research_method",
            "requires": ["Approved compatible prior", "Current and prior standard deviations", "Process noise configuration", "Justified independent current/prior measurement-error assumption", "Research method reference"],
            "limitations": "Zero-drift scalar Gaussian update. Shared errors and physiological growth need an appropriate externally supplied method. No validated nyamplung coefficients ship with this app."},
        "uncertainty": "Explicit temporal correlation and optional justified tree independence; unknown covariance remains unavailable.",
        "canonical_units": {"carbon": "kgC", "biomass": "kg dry biomass", "dbh": "cm", "height": "m"}}


@router.get("/carbon/models")
def models(site_id: str | None = None, db: Session = Depends(get_db), user=Depends(current_user)):
    query = select(CarbonModel)
    if site_id:
        ensure_site_access(db, user, site_id)
        query = query.where(CarbonModel.site_id == site_id)
    if user.role == "viewer":
        query = query.where(CarbonModel.status == "approved")
    visible = []
    for model in db.scalars(query.order_by(CarbonModel.created_at.desc())):
        try:
            ensure_site_access(db, user, model.site_id)
        except HTTPException as error:
            if error.status_code == 403:
                continue
            raise
        visible.append(model_view(model))
    return visible


@router.post("/carbon/models", status_code=201)
def add_model(payload: ModelInput, db: Session = Depends(get_db), user=Depends(require_reviewer)):
    ensure_site_access(db, user, payload.site_id)
    validate_model_values(payload)
    if db.scalar(select(CarbonModel.id).where(CarbonModel.site_id == payload.site_id, CarbonModel.name == payload.name, CarbonModel.version == payload.version)):
        raise HTTPException(409, "This model name/version already exists. Create a new version for changed parameters.")
    model = CarbonModel(id=uid("model"), **payload.model_dump(), status="draft", created_by=user.id, created_at=now())
    db.add(model)
    _audit(db, user, model.site_id, "carbon_model_created", model_view(model), "Created immutable model version")
    db.commit()
    return model_view(model)


@router.post("/carbon/models/{model_id}/review")
def review_model(model_id: str, payload: ReviewInput, db: Session = Depends(get_db), user=Depends(require_reviewer)):
    model = _get(db, CarbonModel, model_id)
    ensure_site_access(db, user, model.site_id)
    if model.status == "approved":
        raise HTTPException(409, "Approved model versions are immutable. Create a new version to change the method.")
    before = model_view(model)
    model.status, model.reviewed_by, model.reviewed_at, model.review_reason = payload.status, user.id, now(), payload.reason
    _audit(db, user, model.site_id, "carbon_model_reviewed", model_view(model), payload.reason, before)
    db.commit()
    return model_view(model)


@router.get("/carbon/runs")
def runs(site_id: str, db: Session = Depends(get_db), user=Depends(require_reviewer)):
    ensure_site_access(db, user, site_id)
    return [columns(run) for run in db.scalars(select(CarbonRun).where(CarbonRun.site_id == site_id).order_by(CarbonRun.created_at.desc()))]


@router.post("/carbon/runs", status_code=201)
def start_run(payload: RunInput, db: Session = Depends(get_db), user=Depends(require_reviewer)):
    ensure_site_access(db, user, payload.site_id)
    run = run_calculation(db, payload, user.id)
    _audit(db, user, payload.site_id, "carbon_run", {"run_id": run.id, "status": run.status, "estimate_count": len(run.estimate_ids)}, "Executed registered equation with input diagnostics")
    db.commit()
    return columns(run)


@router.get("/carbon/estimates")
def estimates(site_id: str, survey_id: str | None = None, tree_id: str | None = None, db: Session = Depends(get_db), user=Depends(current_user)):
    ensure_site_access(db, user, site_id)
    query = select(CarbonEstimate).where(CarbonEstimate.site_id == site_id)
    if survey_id:
        survey_for_site(db, survey_id, site_id)
        query = query.where(CarbonEstimate.survey_id == survey_id)
    if tree_id:
        query = query.where(CarbonEstimate.tree_id == tree_id)
    if user.role == "viewer":
        query = query.where(CarbonEstimate.status == "approved")
    rows = list(db.scalars(query.order_by(CarbonEstimate.created_at.desc(), CarbonEstimate.id)))
    context = stale_context(db, rows)
    return [estimate_view(db, estimate, context) for estimate in rows]


@router.post("/carbon/estimates/{estimate_id}/review")
def review_estimate(estimate_id: str, payload: ReviewInput, db: Session = Depends(get_db), user=Depends(require_reviewer)):
    estimate = _get(db, CarbonEstimate, estimate_id)
    ensure_site_access(db, user, estimate.site_id)
    if estimate.status == "approved":
        raise HTTPException(409, "Approved estimates are immutable. Create and review a replacement estimate.")
    if payload.status == "approved":
        if stale_reasons(db, estimate):
            raise HTTPException(409, "Inputs changed. Recalculate using current observations before approval.")
        observation = _get(db, Observation, estimate.observation_id)
        if observation.status != "approved":
            raise HTTPException(422, "Approve the input observation before approving this estimate.")
        if db.get(CarbonModel, estimate.model_id).status != "approved":
            raise HTTPException(422, "Approve the scientific model before approving its estimate.")
    before = {"status": estimate.status}
    estimate.status, estimate.reviewed_by, estimate.reviewed_at, estimate.review_reason = payload.status, user.id, now(), payload.reason
    _audit(db, user, estimate.site_id, "carbon_estimate_reviewed", {"id": estimate.id, "status": estimate.status}, payload.reason, before, estimate.tree_id)
    db.commit()
    return estimate_view(db, estimate)


@router.post("/carbon/estimates/review-batch")
def review_estimates_batch(payload: BatchEstimateReviewInput, db: Session = Depends(get_db), user=Depends(require_reviewer)):
    """Approve every eligible draft estimate in one survey as one transaction."""
    ensure_site_access(db, user, payload.site_id)
    survey_for_site(db, payload.survey_id, payload.site_id)

    records = list(db.scalars(
        select(CarbonEstimate).where(CarbonEstimate.id.in_(payload.estimate_ids))
    ))
    by_id = {estimate.id: estimate for estimate in records}
    missing_ids = [estimate_id for estimate_id in payload.estimate_ids if estimate_id not in by_id]
    if missing_ids:
        raise HTTPException(422, "Some estimates no longer exist. Refresh the results and try again.")

    # Load dependencies in batches so a large approval does not issue one query
    # per estimate for its observation/model.
    estimate_rows = [by_id[estimate_id] for estimate_id in payload.estimate_ids]
    out_of_scope = [
        estimate for estimate in estimate_rows
        if estimate.site_id != payload.site_id or estimate.survey_id != payload.survey_id
    ]
    if out_of_scope:
        raise HTTPException(422, "All estimates must belong to the selected site and survey.")

    observation_ids = {estimate.observation_id for estimate in estimate_rows}
    model_ids = {estimate.model_id for estimate in estimate_rows}
    observations = {
        observation.id: observation
        for observation in db.scalars(select(Observation).where(Observation.id.in_(observation_ids)))
    } if observation_ids else {}
    freshness_context = stale_context(db, estimate_rows)
    models = {
        model.id: model
        for model in db.scalars(select(CarbonModel).where(CarbonModel.id.in_(model_ids)))
    } if model_ids else {}

    approved_ids = []
    skipped = []
    for estimate in estimate_rows:
        reason = None
        if estimate.status not in {"draft", "submitted"}:
            reason = f"Status '{estimate.status}' tidak termasuk hasil draf yang dapat disetujui massal."
        elif estimate.carbon_kg is None or not math.isfinite(estimate.carbon_kg):
            reason = "Nilai karbon tidak tersedia atau tidak valid."
        else:
            stale = stale_reasons(db, estimate, freshness_context)
            if stale:
                reason = "Input berubah; jalankan ulang perhitungan. " + " ".join(stale)
            else:
                observation = observations.get(estimate.observation_id)
                model = models.get(estimate.model_id)
                if observation is None or observation.status != "approved":
                    reason = "Pengamatan sumber belum disetujui atau tidak tersedia."
                elif model is None or model.status != "approved":
                    reason = "Model perhitungan belum disetujui atau tidak tersedia."

        if reason:
            skipped.append({"estimate_id": estimate.id, "tree_id": estimate.tree_id, "reason": reason})
            continue

        before = {"status": estimate.status}
        estimate.status = "approved"
        estimate.reviewed_by = user.id
        estimate.reviewed_at = now()
        estimate.review_reason = payload.reason
        _audit(
            db, user, estimate.site_id, "carbon_estimate_reviewed",
            {"id": estimate.id, "status": estimate.status, "batch": True},
            payload.reason, before, estimate.tree_id,
        )
        approved_ids.append(estimate.id)

    db.commit()
    return {
        "approved_count": len(approved_ids),
        "approved_ids": approved_ids,
        "skipped_count": len(skipped),
        "skipped": skipped,
    }


@router.post("/carbon/estimates/delete-batch")
def delete_estimates_batch(payload: BatchEstimateDeleteInput, db: Session = Depends(get_db), user=Depends(require_reviewer)):
    """Delete carbon estimates (e.g. duplicate runs) that no frozen record depends on.

    Estimates referenced by a baseline, used as a historical prior, or replaced by a
    conditioned estimate are kept so frozen comparisons stay traceable. The full
    estimate is written to the audit log before removal.
    """
    ensure_site_access(db, user, payload.site_id)
    survey_for_site(db, payload.survey_id, payload.site_id)
    records = {estimate.id: estimate for estimate in db.scalars(
        select(CarbonEstimate).where(CarbonEstimate.id.in_(payload.estimate_ids)))}
    if len(records) != len(payload.estimate_ids):
        raise HTTPException(422, "Sebagian hasil sudah tidak ada. Muat ulang data lalu coba lagi.")
    if any(e.site_id != payload.site_id or e.survey_id != payload.survey_id for e in records.values()):
        raise HTTPException(422, "Semua hasil harus berasal dari lokasi dan survei yang dipilih.")

    targets = set(records)
    protected: dict[str, str] = {}
    for baseline in db.scalars(select(CarbonBaseline).where(CarbonBaseline.site_id == payload.site_id)):
        for estimate_id in targets.intersection(baseline.estimate_ids or []):
            protected.setdefault(estimate_id, f"Dipakai oleh baseline '{baseline.name}' v{baseline.version}.")
    for other in db.scalars(select(CarbonEstimate).where(CarbonEstimate.site_id == payload.site_id)):
        if other.id in targets:
            continue
        prior_id = (other.provenance or {}).get("historical_conditioning", {}).get("prior_estimate_id")
        if prior_id in targets:
            protected.setdefault(prior_id, "Dipakai sebagai prior historis oleh hasil lain.")
        if other.supersedes_id in targets:
            protected.setdefault(other.supersedes_id, "Sudah digantikan oleh hasil terkondisi; hapus hasil tersebut lebih dulu.")
    if protected:
        tags = {t.id: t.tag for t in db.scalars(select(Tree).where(Tree.id.in_({records[i].tree_id for i in protected})))}
        detail = "; ".join(f"{tags.get(records[i].tree_id, records[i].tree_id)}: {why}" for i, why in protected.items())
        raise HTTPException(409, f"Hasil berikut tidak dapat dihapus. {detail}")

    for estimate in records.values():
        _audit(db, user, estimate.site_id, "carbon_estimate_deleted", None, payload.reason, columns(estimate), estimate.tree_id)
        db.delete(estimate)
    for run in db.scalars(select(CarbonRun).where(CarbonRun.site_id == payload.site_id)):
        if targets.intersection(run.estimate_ids or []):
            run.estimate_ids = [estimate_id for estimate_id in run.estimate_ids if estimate_id not in targets]
    db.commit()
    return {"deleted_count": len(targets), "deleted_ids": payload.estimate_ids}


@router.post("/carbon/estimates/import", status_code=201)
def import_estimates(payload: ImportInput, db: Session = Depends(get_db), user=Depends(require_reviewer)):
    ensure_site_access(db, user, payload.site_id)
    survey = survey_for_site(db, payload.survey_id, payload.site_id)
    model = _get(db, CarbonModel, payload.model_id)
    if model.site_id != payload.site_id:
        raise HTTPException(422, "Model must belong to the selected site.")
    if model.status != "approved":
        raise HTTPException(422, "Approve the scientific model before importing its outputs.")
    content_hash = digest(payload.model_dump(exclude={"idempotency_key"}))
    previous = db.scalar(select(CarbonRun).where(CarbonRun.site_id == payload.site_id, CarbonRun.idempotency_key == payload.idempotency_key))
    if previous:
        if previous.inputs.get("import_sha256") != content_hash:
            raise HTTPException(409, "Idempotency key was already used for different inputs.")
        return columns(previous)
    latest = latest_observations(db, survey.id)
    checked, seen = [], set()
    for row_number, record in enumerate(payload.records, 1):
        tree = db.get(Tree, record.tree_id)
        obs = db.get(Observation, record.observation_id)
        if not tree or tree.site_id != payload.site_id or not obs or obs.tree_id != record.tree_id or obs.survey_id != survey.id:
            raise HTTPException(422, f"Record {row_number}: tree and observation must belong to the selected site and survey.")
        if latest.get(tree.id) is None or latest[tree.id].id != obs.id:
            raise HTTPException(422, f"Record {row_number}: use the latest observation revision.")
        if record.pool != model.pool:
            raise HTTPException(422, f"Record {row_number}: carbon pool differs from model pool.")
        if model.species and tree.species.casefold().strip() not in {s.casefold().strip() for s in model.species}:
            raise HTTPException(422, f"Record {row_number}: species is outside model applicability.")
        if record.tree_id in seen:
            raise HTTPException(422, f"Record {row_number}: duplicate tree in this import.")
        if record.stddev_kg is not None and not record.provenance.get("uncertainty_method"):
            raise HTTPException(422, f"Record {row_number}: an uncertainty_method is required when stddev_kg is supplied.")
        seen.add(tree.id)
        checked.append((record, tree, obs))
    run = CarbonRun(id=uid("run"), site_id=payload.site_id, survey_id=survey.id, model_id=model.id,
        idempotency_key=payload.idempotency_key, status="completed", inputs={"import_sha256": content_hash, "type": "external_estimates", "model": model_view(model)},
        diagnostics=[], estimate_ids=[], created_by=user.id, created_at=now(), finished_at=now())
    db.add(run)
    db.flush()
    ids = []
    for record, tree, obs in checked:
        estimate = make_estimate(db, tree, obs, survey, model, user.id, run.id,
            {"carbon_kg": record.carbon_kg, "biomass_kg": record.biomass_kg, "stddev_kg": record.stddev_kg},
            {"type": "external_import", **record.provenance})
        estimate.quality_flags = copy.deepcopy(record.quality_flags)
        ids.append(estimate.id)
    run.estimate_ids = ids
    _audit(db, user, payload.site_id, "carbon_estimates_imported", {"run_id": run.id, "count": len(ids), "sha256": content_hash}, "Imported draft scientific outputs with explicit provenance")
    db.commit()
    return columns(run)


@router.post("/carbon/condition", status_code=201)
def historical_conditioning(payload: ConditioningInput, db: Session = Depends(get_db), user=Depends(require_reviewer)):
    measured, prior = _get(db, CarbonEstimate, payload.estimate_id), _get(db, CarbonEstimate, payload.prior_estimate_id)
    ensure_site_access(db, user, measured.site_id)
    ensure_site_access(db, user, prior.site_id)
    estimate = condition_estimate(db, payload, user.id)
    _audit(db, user, estimate.site_id, "historical_conditioning", {"estimate_id": estimate.id, "method": estimate.provenance["historical_conditioning"]}, payload.assumption_justification, tree_id=estimate.tree_id)
    db.commit()
    return estimate_view(db, estimate)


def baseline_view(baseline):
    result = columns(baseline)
    result["estimate_count"] = len(baseline.estimate_ids)
    result["model_id"] = baseline.snapshot["model"]["id"]
    result["pool"] = baseline.snapshot["model"]["pool"]
    return result


@router.get("/carbon/baselines")
def baselines(site_id: str, db: Session = Depends(get_db), user=Depends(current_user)):
    ensure_site_access(db, user, site_id)
    return [baseline_view(b) for b in db.scalars(select(CarbonBaseline).where(CarbonBaseline.site_id == site_id).order_by(CarbonBaseline.approved_at.desc()))]


@router.post("/carbon/baselines", status_code=201)
def add_baseline(payload: BaselineInput, db: Session = Depends(get_db), user=Depends(require_reviewer)):
    ensure_site_access(db, user, payload.site_id)
    baseline = create_baseline(db, payload, user)
    _audit(db, user, payload.site_id, "carbon_baseline_approved", {"baseline_id": baseline.id, "estimate_ids": baseline.estimate_ids, "version": baseline.version}, "Approved immutable baseline snapshot")
    db.commit()
    return baseline_view(baseline)


@router.get("/carbon/compare")
def comparison(site_id: str, baseline_id: str, survey_id: str,
    temporal_correlation: float | None = Query(default=None, ge=-1, le=1), assume_tree_independence: bool = False,
    selected_tree_ids: str | None = None, db: Session = Depends(get_db), user=Depends(current_user)):
    ensure_site_access(db, user, site_id)
    return compare(db, site_id, baseline_id, survey_id, temporal_correlation, assume_tree_independence,
                   selected_tree_ids.split(",") if selected_tree_ids is not None else None)


@router.post('/carbon/compare')
def scoped_comparison(payload: ComparisonInput, db: Session = Depends(get_db), user=Depends(current_user)):
    ensure_site_access(db, user, payload.site_id)
    return compare(db, payload.site_id, payload.baseline_id, payload.survey_id,
        payload.temporal_correlation, payload.assume_tree_independence, payload.selected_tree_ids)


def report_view(report, include_snapshot=False):
    result = columns(report)
    result["summary"] = report.snapshot["comparison"]["summary"]
    if not include_snapshot:
        result.pop("snapshot")
    return result


@router.get("/reports")
def reports(site_id: str, db: Session = Depends(get_db), user=Depends(current_user)):
    ensure_site_access(db, user, site_id)
    return [report_view(report) for report in db.scalars(select(CarbonReport).where(CarbonReport.site_id == site_id).order_by(CarbonReport.created_at.desc()))]


@router.post("/reports", status_code=201)
def add_report(payload: ReportInput, db: Session = Depends(get_db), user=Depends(require_reviewer)):
    ensure_site_access(db, user, payload.site_id)
    result = compare(db, payload.site_id, payload.baseline_id, payload.survey_id, payload.temporal_correlation,
                     payload.assume_tree_independence, payload.selected_tree_ids, payload.area)
    if not result["rows"]:
        raise HTTPException(422, "No compatible approved tree pairs are available. Resolve comparison exclusions before creating a report.")
    timestamp = now()
    snapshot = {"schema_version": "prime-step-carbon-report-1", "name": payload.name, "created_at": timestamp,
                "reviewer": {"id": user.id, "name": user.name}, "comparison": result,
                "validation_notice": "Synthetic software demonstration; not field-validated carbon findings." if result["is_demo"] else "Researcher-approved inputs; field validation and uncertainty assumptions remain the responsibility of the scientific method owner."}
    report = CarbonReport(id=uid("report"), site_id=payload.site_id, baseline_id=payload.baseline_id, survey_id=payload.survey_id,
        name=payload.name, snapshot=snapshot, snapshot_sha256=digest(snapshot), created_by=user.id,
        created_at=timestamp, status="demo" if result["is_demo"] else "approved", is_demo=result["is_demo"])
    db.add(report)
    _audit(db, user, payload.site_id, "carbon_report_frozen", {"report_id": report.id, "snapshot_sha256": report.snapshot_sha256}, "Frozen approved comparison inputs and exclusions")
    db.commit()
    return report_view(report)


@router.get("/reports/{report_id}")
def report_detail(report_id: str, db: Session = Depends(get_db), user=Depends(current_user)):
    report = _get(db, CarbonReport, report_id)
    ensure_site_access(db, user, report.site_id)
    return report_view(report, include_snapshot=True)


def _csv(report):
    stream = io.StringIO(newline="")
    fields = ["record_type", "report_id", "snapshot_sha256", "is_demo", "baseline_survey_date", "current_survey_date", "interval_days", "pool", "units",
              "tree_id", "tree_tag", "longitude", "latitude", "baseline_carbon_kg", "current_carbon_kg", "delta_kg", "annualized_kg_per_year",
              "delta_stddev_kg", "delta_interval_95_kg", "baseline_estimate_id", "current_estimate_id", "model_id", "reasons", "provenance_json"]
    writer = csv.DictWriter(stream, fieldnames=fields, extrasaction="ignore")
    writer.writeheader()
    comparison = report.snapshot["comparison"]
    common = {"report_id": report.id, "snapshot_sha256": report.snapshot_sha256, "is_demo": report.is_demo,
              "baseline_survey_date": comparison["baseline_survey"]["acquired_at"], "current_survey_date": comparison["current_survey"]["acquired_at"],
              "interval_days": comparison["interval_days"], "pool": comparison["scope"]["pool"], "units": "kgC"}
    writer.writerow({**common, "record_type": "metadata", "provenance_json": json.dumps({k: v for k, v in report.snapshot.items() if k != "comparison"}, ensure_ascii=False)})
    writer.writerow({**common, "record_type": "summary", **comparison["summary"], "provenance_json": json.dumps({"scope": comparison["scope"], "uncertainty": comparison["uncertainty"], "model": comparison["model"]}, ensure_ascii=False)})
    for row in comparison["rows"]:
        writer.writerow({**common, **row, "record_type": "eligible_tree", "delta_interval_95_kg": json.dumps(row["delta_interval_95_kg"]),
                         "provenance_json": json.dumps({"baseline": row["baseline"], "current": row["current"]}, ensure_ascii=False)})
    for row in comparison["excluded"]:
        writer.writerow({**common, **row, "record_type": "excluded_tree", "reasons": "; ".join(row["reasons"]), "provenance_json": json.dumps(row, ensure_ascii=False)})
    # Neutralize formula-like human-entered strings while retaining numeric fields.
    safe = io.StringIO(newline="")
    safe_writer = csv.writer(safe)
    numeric_fields = {"longitude", "latitude", "baseline_carbon_kg", "current_carbon_kg", "delta_kg", "annualized_kg_per_year", "delta_stddev_kg"}
    for cells in csv.reader(io.StringIO(stream.getvalue())):
        safe_writer.writerow([("'" + cell if cell and cell[0] in "=+@-\t\r" and fields[i] not in numeric_fields else cell) for i, cell in enumerate(cells)])
    return ("\ufeff" + safe.getvalue()).encode("utf-8")


def _geojson(report):
    comparison = report.snapshot["comparison"]
    features = []
    for row in comparison["rows"]:
        geometry = {"type": "Point", "coordinates": [row["longitude"], row["latitude"]]} if row["longitude"] is not None and row["latitude"] is not None else None
        features.append({"type": "Feature", "id": row["tree_id"], "geometry": geometry, "properties": copy.deepcopy(row)})
    return json.dumps({"type": "FeatureCollection", "features": features, "report_id": report.id, "snapshot_sha256": report.snapshot_sha256,
        "metadata": {k: v for k, v in report.snapshot.items() if k != "comparison"}, "comparison": {k: v for k, v in comparison.items() if k != "rows"}}, ensure_ascii=False, allow_nan=False).encode("utf-8")


def _pdf(report):
    from reportlab.lib import colors
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.graphics.shapes import Circle, Drawing, Line, Rect, String
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak
    stream = io.BytesIO()
    styles = getSampleStyleSheet()
    comparison, summary = report.snapshot["comparison"], report.snapshot["comparison"]["summary"]
    doc = SimpleDocTemplate(stream, pagesize=(210 * mm, 297 * mm), rightMargin=17 * mm, leftMargin=17 * mm, topMargin=17 * mm, bottomMargin=17 * mm,
                            title=report.name, author="PRIME SteP", invariant=1)
    story = []
    def paragraph(text, style="BodyText"):
        story.append(Paragraph(escape(str(text)), styles[style]))
        story.append(Spacer(1, 5))
    def number(value):
        return "Not assessed" if value is None else f"{value:,.3f}"
    paragraph("PRIME SteP | Carbon monitoring", "Title")
    paragraph(report.name, "Heading1")
    paragraph(report.snapshot["validation_notice"])
    paragraph(f"Site: {comparison['site']['name']} | Pool: {comparison['scope']['pool']}")
    paragraph(f"Baseline: {comparison['baseline_name']} v{comparison['baseline_version']} ({comparison['baseline_survey']['acquired_at']})")
    paragraph(f"Current survey: {comparison['current_survey']['name']} ({comparison['current_survey']['acquired_at']}); interval {comparison['interval_days']} days.")
    paragraph(f"Frozen {report.created_at}; reviewer: {report.snapshot['reviewer']['name']}.")
    paragraph(comparison["scope"]["label"])
    table = Table([["Metric", "Value"], ["Eligible trees", summary["eligible_trees"]], ["Excluded trees", summary["excluded_trees"]],
        ["Baseline stock (kg C)", number(summary["baseline_carbon_kg"])], ["Current stock (kg C)", number(summary["current_carbon_kg"])],
        ["Stock change (kg C)", number(summary["delta_kg"])], ["Annualized change (kg C/year)", number(summary["annualized_kg_per_year"])],
        ["Change standard deviation (kg C)", number(summary["delta_stddev_kg"])]], colWidths=[110 * mm, 60 * mm])
    table.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#163b2a")), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                              ("GRID", (0, 0), (-1, -1), .3, colors.HexColor("#d0d9d3")), ("BOTTOMPADDING", (0, 0), (-1, -1), 7)]))
    story.extend([table, Spacer(1, 12)])
    points = [(r["longitude"], r["latitude"], r["delta_kg"]) for r in comparison["rows"] if r["longitude"] is not None and r["latitude"] is not None]
    if points:
        drawing = Drawing(480, 190)
        drawing.add(Rect(0, 0, 480, 190, fillColor=colors.HexColor("#eef4ee"), strokeColor=colors.HexColor("#cbd5cb")))
        minx, maxx = min(p[0] for p in points), max(p[0] for p in points)
        miny, maxy = min(p[1] for p in points), max(p[1] for p in points)
        coslat = math.cos(math.radians((miny + maxy) / 2))
        scale = min(430 / max((maxx - minx) * coslat, 1e-7), 135 / max(maxy - miny, 1e-7))
        for x, y, change in points:
            drawing.add(Circle(25 + (x - minx) * coslat * scale, 30 + (y - miny) * scale, 3,
                fillColor=colors.HexColor("#267749" if change >= 0 else "#b76531"), strokeColor=colors.white))
        drawing.add(String(12, 176, "Eligible tree locations | green: nonnegative change; brown: decrease", fontSize=8))
        drawing.add(String(12, 8, f"WGS84 tree positions; schematic local map, no imagery. N up. {minx:.6f} to {maxx:.6f} E", fontSize=7))
        story.extend([drawing, Spacer(1, 8)])
    paragraph("Uncertainty and scope", "Heading2")
    paragraph(comparison["uncertainty"]["method"])
    paragraph(f"Temporal correlation: {comparison['uncertainty']['temporal_correlation']}; assume independent trees: {comparison['uncertainty']['assume_tree_independence']}.")
    for reason in comparison["uncertainty"]["reasons"]:
        paragraph(reason)
    if summary["delta_interval_95_kg"] is not None:
        paragraph(f"Conditional 95% normal interval (kg C): {summary['delta_interval_95_kg'][0]:.3f} to {summary['delta_interval_95_kg'][1]:.3f}.")
    paragraph(comparison["scope"]["coverage_note"])
    paragraph(f"Selection: {json.dumps({'tree_ids': comparison['scope']['selected_tree_ids'], 'area': comparison['scope']['selected_area']})}")
    paragraph("Biological method", "Heading2")
    model = comparison["model"]
    paragraph(f"{model['name']} v{model['version']} | {model['family']} | ID {model['id']}")
    paragraph(model["reference"])
    paragraph(f"Parameters: {json.dumps(model['parameters'], sort_keys=True)}")
    paragraph(f"Species: {', '.join(model['species'])}. Applicability: {json.dumps(model['applicability'])}")
    story.append(PageBreak())
    paragraph("Tree results", "Heading1")
    data = [["Tree", "Baseline kg C", "Current kg C", "Delta kg C", "kg C/year"]]
    for row in comparison["rows"]:
        data.append([Paragraph(escape(row["tree_tag"]), styles["BodyText"]), number(row["baseline_carbon_kg"]), number(row["current_carbon_kg"]), number(row["delta_kg"]), number(row["annualized_kg_per_year"])])
    table = Table(data, repeatRows=1, colWidths=[38 * mm, 35 * mm, 35 * mm, 32 * mm, 32 * mm])
    table.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e4eee6")), ("FONTSIZE", (0, 0), (-1, -1), 8), ("GRID", (0, 0), (-1, -1), .25, colors.lightgrey), ("VALIGN", (0, 0), (-1, -1), "TOP")]))
    story.append(table)
    paragraph("Exclusions", "Heading2")
    if not comparison["excluded"]:
        paragraph("No exclusions within this matched-tree scope.")
    for excluded in comparison["excluded"]:
        paragraph(f"{excluded['tree_tag']}: {'; '.join(excluded['reasons'])}")
    paragraph("Traceability appendix", "Heading2")
    paragraph(f"Report ID: {report.id}")
    paragraph(f"Snapshot SHA-256: {report.snapshot_sha256}")
    paragraph("CSV and GeoJSON downloads contain the complete frozen input, model, uncertainty, and reviewer records for each estimate.")
    for row in comparison["rows"]:
        paragraph(f"{row['tree_tag']}: baseline {row['baseline_estimate_id']} (observation {row['baseline']['observation_id']}, revision {row['baseline']['observation_revision']}); current {row['current_estimate_id']} (observation {row['current']['observation_id']}, revision {row['current']['observation_revision']}).")
    def footer(canvas, document):
        canvas.setFont("Helvetica", 7)
        canvas.drawString(17 * mm, 10 * mm, f"PRIME SteP | Frozen report | {'SYNTHETIC DEMONSTRATION | ' if report.is_demo else ''}Page {document.page}")
    doc.build(story, onFirstPage=footer, onLaterPages=footer)
    return stream.getvalue()


@router.get("/reports/{report_id}/download")
def download_report(report_id: str, format: Literal["pdf", "csv", "geojson"] = "pdf", db: Session = Depends(get_db), user=Depends(current_user)):
    report = _get(db, CarbonReport, report_id)
    ensure_site_access(db, user, report.site_id)
    if digest(report.snapshot) != report.snapshot_sha256:
        raise HTTPException(409, "Frozen report integrity check failed; restore the recorded snapshot before export.")
    render, media = {"pdf": (_pdf, "application/pdf"), "csv": (_csv, "text/csv; charset=utf-8"), "geojson": (_geojson, "application/geo+json")}[format]
    return Response(render(report), media_type=media, headers={"Content-Disposition": f'attachment; filename="prime-step-{report.id}.{format}"', "X-Snapshot-SHA256": report.snapshot_sha256})


def seed(db):
    """Seed demonstrably synthetic stocks only when the core demonstration exists."""
    if db.get(CarbonModel, "demo-carbon-model-v1"):
        return
    site = db.get(Site, "demo-site")
    surveys = [db.get(Survey, value) for value in ("survey-june-2026", "survey-october-2026")]
    actor = db.scalar(select(User).where(User.role == "admin"))
    if not site or not site.is_demo or not actor or not all(surveys):
        return
    trees = list(db.scalars(select(Tree).where(Tree.site_id == site.id)))
    model = CarbonModel(id="demo-carbon-model-v1", site_id=site.id, name="Synthetic workflow equation", version="1.0-demo",
        family="power_dbh_height", parameters={"coefficient": 0.07, "dbh_exponent": 2.0, "height_exponent": 1.0, "carbon_fraction": 0.47, "relative_sd": 0.15},
        species=sorted({tree.species for tree in trees}), applicability={}, pool="aboveground_living_biomass",
        reference="Synthetic coefficients chosen solely to exercise software workflows. This is not a validated nyamplung biomass or carbon equation.",
        status="approved", is_demo=True, created_by=actor.id, created_at=now(), reviewed_by=actor.id, reviewed_at=now(), review_reason="Synthetic demonstration only")
    db.add(model)
    db.flush()
    for survey in surveys:
        payload = RunInput(site_id=site.id, survey_id=survey.id, model_id=model.id, idempotency_key=f"demo-{survey.id}")
        run = run_calculation(db, payload, actor.id)
        for estimate_id in run.estimate_ids:
            estimate = db.get(CarbonEstimate, estimate_id)
            estimate.status, estimate.reviewed_by, estimate.reviewed_at, estimate.review_reason = "approved", actor.id, now(), "Synthetic demonstration only"
    db.flush()
    if active_approved(db, site.id, surveys[0].id):
        create_baseline(db, BaselineInput(site_id=site.id, survey_id=surveys[0].id, name="June 2026 · synthetic baseline", model_id=model.id), actor)
    db.commit()
