import csv
import hashlib
import io
import json
import re
import secrets
from collections import defaultdict, deque
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from time import monotonic
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse
from PIL import Image, UnidentifiedImageError
from pydantic import ValidationError
from pyproj import Geod
from shapely.geometry import shape
from sqlalchemy import or_, select, text
from sqlalchemy.orm import Session
from .auth import ALLOWED_ORIGINS, COOKIE_SECURE, CSRF_COOKIE, SESSION_COOKIE, check_origin, current_user, digest, ensure_site_access, password_hash, require_admin, require_editor, require_reviewer, verify_password
from .db import ASSET_DIR, Base, get_db
from .models import Attachment, AuditEvent, DatasetLayer, ImportBatch, LoginSession, Membership, Observation, Site, Survey, Tree, TreeGeometryRevision, User, now, uid
from .carbon_models import CarbonEstimate, CarbonRun
from .schemas import BatchReviewInput, LayerInput, LoginInput, ObservationCorrection, ObservationInput, ReviewInput, SiteInput, SurveyInput, SurveyPatch, TreeInput, TreePatch, UserInput, UserPatch

router = APIRouter(prefix="/api")
_attempts = defaultdict(deque)
_geod = Geod(ellps="WGS84")


def serialize(row, exclude=()):
    return {column.key: getattr(row, column.key) for column in row.__table__.columns if column.key not in exclude}


def user_view(user):
    return serialize(user, {"password_hash"})


def audit(db, user, site_id, action, before=None, after=None, reason="", tree_id=None):
    db.add(AuditEvent(site_id=site_id, tree_id=tree_id, actor_id=user.id, action=action, before=before, after=after, reason=reason))


def get_tree(db, user, tree_id, lock=False):
    query = select(Tree).where(Tree.id == tree_id)
    tree = db.scalar(query.with_for_update() if lock else query)
    if not tree:
        raise HTTPException(404, "Tree not found")
    ensure_site_access(db, user, tree.site_id)
    return tree


def get_survey(db, user, survey_id, site_id=None):
    survey = db.get(Survey, survey_id)
    if not survey:
        raise HTTPException(404, "Survey not found")
    ensure_site_access(db, user, survey.site_id)
    if site_id and survey.site_id != site_id:
        raise HTTPException(422, "Survey and tree must belong to the same site")
    return survey


def check_revision(row, revision):
    if row.revision != revision:
        raise HTTPException(409, {"message": "This record changed. Reload and review the latest version before saving.", "current_revision": row.revision})


def latest_observations(db, tree_ids, survey_id=None, viewer=False):
    if not tree_ids:
        return {}
    superseded = select(Observation.supersedes_id).where(Observation.supersedes_id.is_not(None))
    query = select(Observation).where(Observation.tree_id.in_(tree_ids), Observation.id.not_in(superseded))
    if survey_id:
        query = query.where(Observation.survey_id == survey_id)
    if viewer:
        query = query.where(Observation.status == "approved")
    result = {}
    for observation in db.scalars(query.order_by(Observation.observed_at, Observation.created_at)):
        result[observation.tree_id] = observation
    return result


def geometry_map(db, tree_ids, survey_id=None):
    if not survey_id or not tree_ids:
        return {}
    rows = db.scalars(select(TreeGeometryRevision).where(TreeGeometryRevision.tree_id.in_(tree_ids), TreeGeometryRevision.survey_id == survey_id).order_by(TreeGeometryRevision.revision))
    return {row.tree_id: row for row in rows}


def tree_view(tree, observation=None, geometry=None, survey_id=None):
    output = serialize(tree)
    if survey_id:
        output["crown_geojson"] = None
    if geometry:
        output.update({"longitude": geometry.longitude, "latitude": geometry.latitude, "crown_geojson": geometry.crown_geojson, "crown_area_m2": geometry.crown_area_m2, "geometry_revision": geometry.revision})
    output.setdefault("crown_area_m2", crown_area(output.get("crown_geojson")))
    output["observation"] = serialize(observation) if observation else None
    output["condition"] = observation.condition if observation else "unknown"
    return output


def crown_area(geojson):
    if not geojson:
        return None
    return round(abs(_geod.geometry_area_perimeter(shape(geojson))[0]), 3)


def geometry_revision(db, tree, survey_id, user, reason, values):
    previous = db.scalar(select(TreeGeometryRevision).where(TreeGeometryRevision.tree_id == tree.id, TreeGeometryRevision.survey_id == survey_id).order_by(TreeGeometryRevision.revision.desc()))
    crown = values.get("crown_geojson", previous.crown_geojson if previous else tree.crown_geojson)
    db.add(TreeGeometryRevision(tree_id=tree.id, survey_id=survey_id, longitude=values.get("longitude", previous.longitude if previous else tree.longitude), latitude=values.get("latitude", previous.latitude if previous else tree.latitude), crown_geojson=crown, crown_area_m2=crown_area(crown), revision=previous.revision + 1 if previous else 1, actor_id=user.id, reason=reason))


@router.post("/auth/login")
def login(data: LoginInput, request: Request, response: Response, db: Session = Depends(get_db)):
    check_origin(request)
    key = ((request.client.host if request.client else "unknown"), data.email.lower())
    history = _attempts[key]
    instant = monotonic()
    while history and history[0] < instant - 60:
        history.popleft()
    if len(history) >= 10:
        raise HTTPException(429, "Too many sign-in attempts. Try again in one minute.")
    history.append(instant)
    user = db.scalar(select(User).where(User.email == data.email.lower()))
    if not user or not user.active or not verify_password(data.password, user.password_hash):
        raise HTTPException(401, "Email or password is incorrect")
    old = request.cookies.get(SESSION_COOKIE)
    if old:
        old_session = db.get(LoginSession, digest(old))
        if old_session:
            db.delete(old_session)
    token, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    db.add(LoginSession(id=digest(token), user_id=user.id, csrf_hash=digest(csrf), expires_at=(datetime.now(timezone.utc) + timedelta(hours=12)).isoformat()))
    db.commit()
    history.clear()
    response.set_cookie(SESSION_COOKIE, token, httponly=True, secure=COOKIE_SECURE, samesite="lax", max_age=43200, path="/")
    response.set_cookie(CSRF_COOKIE, csrf, httponly=False, secure=COOKIE_SECURE, samesite="lax", max_age=43200, path="/")
    return {**user_view(user), "csrf_token": csrf}


@router.post("/auth/logout")
def logout(request: Request, response: Response, user: User = Depends(current_user), db: Session = Depends(get_db)):
    session = db.get(LoginSession, digest(request.cookies[SESSION_COOKIE]))
    db.delete(session)
    db.commit()
    response.delete_cookie(SESSION_COOKIE, path="/")
    response.delete_cookie(CSRF_COOKIE, path="/")
    return {"ok": True}


@router.get("/auth/me")
def me(request: Request, user: User = Depends(current_user)):
    return {**user_view(user), "csrf_token": request.cookies.get(CSRF_COOKIE)}


def allowed_sites(db, user):
    query = select(Site)
    if user.role != "admin":
        query = query.join(Membership).where(Membership.user_id == user.id)
    return list(db.scalars(query.order_by(Site.name)))


@router.get("/bootstrap")
def bootstrap(request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    sites = allowed_sites(db, user)
    surveys = list(db.scalars(select(Survey).where(Survey.site_id.in_([s.id for s in sites])).order_by(Survey.acquired_at)))
    return {"user": {**user_view(user), "csrf_token": request.cookies.get(CSRF_COOKIE)}, "sites": [serialize(s) for s in sites], "surveys": [serialize(s) for s in surveys]}


@router.get("/sites")
def sites(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return [serialize(site) for site in allowed_sites(db, user)]


@router.post("/sites", status_code=201)
def add_site(data: SiteInput, user: User = Depends(require_reviewer), db: Session = Depends(get_db)):
    site = Site(**data.model_dump())
    db.add(site)
    db.flush()
    db.add(Membership(user_id=user.id, site_id=site.id))
    audit(db, user, site.id, "site.created", after=serialize(site))
    db.commit()
    return serialize(site)


@router.get("/surveys")
def surveys(site_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    ensure_site_access(db, user, site_id)
    return [serialize(row) for row in db.scalars(select(Survey).where(Survey.site_id == site_id).order_by(Survey.acquired_at))]


@router.post("/surveys", status_code=201)
def add_survey(data: SurveyInput, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    ensure_site_access(db, user, data.site_id)
    values = data.model_dump(mode="json")
    values["acquired_at"] = values["acquired_at"] or ""
    survey = Survey(**values)
    db.add(survey)
    db.flush()
    audit(db, user, survey.site_id, "survey.created", after=serialize(survey))
    db.commit()
    return serialize(survey)


@router.patch("/surveys/{survey_id}")
def edit_survey(survey_id: str, data: SurveyPatch, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    survey = db.scalar(select(Survey).where(Survey.id == survey_id).with_for_update())
    if not survey:
        raise HTTPException(404, "Survey not found")
    ensure_site_access(db, user, survey.site_id)
    check_revision(survey, data.revision)
    if data.status in {"approved", "archived"} and user.role not in {"admin", "researcher"}:
        raise HTTPException(403, "A researcher must approve or archive a survey")
    values = data.model_dump(mode="json", exclude_unset=True, exclude={"revision", "reason"})
    if "acquired_at" in values:
        values["acquired_at"] = values["acquired_at"] or ""
    if any(value is None for key, value in values.items() if key != "coverage"):
        raise HTTPException(422, "Required survey fields cannot be null")
    if values.get("status", survey.status) == "approved":
        try:
            date.fromisoformat(values.get("acquired_at", survey.acquired_at))
        except (TypeError, ValueError):
            raise HTTPException(422, "An approved survey requires a verified acquisition date. Keep undated surveys as drafts until the date is known.")
    before = serialize(survey)
    for key, value in values.items():
        setattr(survey, key, value)
    survey.revision += 1
    audit(db, user, survey.site_id, "survey.corrected", before=before, after=serialize(survey), reason=data.reason)
    db.commit()
    return serialize(survey)


def survey_dependents(db, survey_id):
    """Count records that make a survey part of the measurement history.

    Only setup records (protocol, plots with no recorded rows, uncommitted
    import previews) may be removed together with a survey.
    """
    from sqlalchemy import func
    from .carbon_models import CarbonBaseline, CarbonReport
    from .fieldwork import PlotTreeRecord, SamplePlot, SoilSample
    from .lidar import Scan

    def count(model, *conditions):
        return db.scalar(select(func.count()).select_from(model).where(*conditions)) or 0

    plot_ids = select(SamplePlot.id).where(SamplePlot.survey_id == survey_id)
    return {
        "pengukuran pohon": count(Observation, Observation.survey_id == survey_id),
        "revisi posisi pohon": count(TreeGeometryRevision, TreeGeometryRevision.survey_id == survey_id),
        "baris pohon plot": count(PlotTreeRecord, PlotTreeRecord.plot_id.in_(plot_ids)),
        "sampel tanah": count(SoilSample, SoilSample.plot_id.in_(plot_ids)),
        "impor tersimpan": count(ImportBatch, ImportBatch.survey_id == survey_id, ImportBatch.status != "preview"),
        "lapisan peta": count(DatasetLayer, DatasetLayer.survey_id == survey_id),
        "lampiran": count(Attachment, Attachment.survey_id == survey_id),
        "scan LiDAR": count(Scan, Scan.survey_id == survey_id),
        "proses karbon": count(CarbonRun, CarbonRun.survey_id == survey_id),
        "estimasi karbon": count(CarbonEstimate, CarbonEstimate.survey_id == survey_id),
        "baseline karbon": count(CarbonBaseline, CarbonBaseline.survey_id == survey_id),
        "laporan karbon": count(CarbonReport, CarbonReport.survey_id == survey_id),
    }


@router.delete("/surveys/{survey_id}")
def delete_survey(survey_id: str, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    from sqlalchemy import delete
    from . import lidar
    from .fieldwork import SamplePlot, SurveyProtocol

    survey = db.scalar(select(Survey).where(Survey.id == survey_id).with_for_update())
    if not survey:
        raise HTTPException(404, "Survey not found")
    ensure_site_access(db, user, survey.site_id)
    if survey.status in {"approved", "archived"} and user.role not in {"admin", "researcher"}:
        raise HTTPException(403, "Hanya peneliti yang dapat menghapus survei yang sudah disetujui atau diarsipkan.")
    blocking = {label: total for label, total in survey_dependents(db, survey.id).items() if total}
    raster_dir = (lidar.ASSET_DIR / "multispectral" / survey.id).resolve()
    if raster_dir.is_dir() and any(raster_dir.iterdir()):
        blocking["data multispektral"] = 1
    if blocking:
        summary = ", ".join(f"{total} {label}" for label, total in blocking.items())
        raise HTTPException(409, {
            "message": f"Survei \"{survey.name}\" masih memiliki data ({summary}). Hapus data tersebut terlebih dahulu, atau arsipkan survei ini.",
            "dependents": blocking,
        })
    before = serialize(survey)
    db.execute(delete(ImportBatch).where(ImportBatch.survey_id == survey.id))
    db.execute(delete(SamplePlot).where(SamplePlot.survey_id == survey.id))
    db.execute(delete(SurveyProtocol).where(SurveyProtocol.survey_id == survey.id))
    db.delete(survey)
    audit(db, user, before["site_id"], "survey.deleted", before=before, reason="Survei dihapus.")
    db.commit()
    if raster_dir.is_dir():
        try:
            raster_dir.rmdir()
        except OSError:
            pass
    return {"ok": True, "id": survey_id}


@router.get("/trees")
def trees(site_id: str, survey_id: str | None = None, q: str = "", condition: str | None = None, review_status: str | None = None, plot: str | None = None, species: str | None = None, missing: bool = False, bbox: str | None = None, include_archived: bool = False, user: User = Depends(current_user), db: Session = Depends(get_db)):
    ensure_site_access(db, user, site_id)
    if survey_id:
        get_survey(db, user, survey_id, site_id)
    query = select(Tree).where(Tree.site_id == site_id)
    # A selected survey is a distinct monitoring snapshot. Return only trees
    # that have an observation in that survey; otherwise points from older or
    # other surveys leak into the active map because Tree rows are site-level.
    if survey_id:
        query = query.where(
            Tree.id.in_(
                select(Observation.tree_id).where(Observation.survey_id == survey_id)
            )
        )
    if not include_archived:
        query = query.where(Tree.archived.is_(False))
    if q:
        query = query.where(or_(Tree.tag.ilike(f"%{q}%"), Tree.id.ilike(f"%{q}%"), Tree.species.ilike(f"%{q}%")))
    if plot:
        query = query.where(Tree.plot == plot)
    if species:
        query = query.where(Tree.species == species)
    bounds = None
    if bbox:
        try:
            bounds = [float(v) for v in bbox.split(",")]
            if len(bounds) != 4 or not (-180 <= bounds[0] < bounds[2] <= 180 and -90 <= bounds[1] < bounds[3] <= 90):
                raise ValueError()
        except ValueError:
            raise HTTPException(422, "bbox must be west,south,east,north in WGS84")
        if not survey_id:
            if db.bind.dialect.name == "postgresql":
                query = query.where(text("ST_Intersects(trees.geom, ST_MakeEnvelope(:west,:south,:east,:north,4326))")).params(west=bounds[0], south=bounds[1], east=bounds[2], north=bounds[3])
            else:
                query = query.where(Tree.longitude.between(bounds[0], bounds[2]), Tree.latitude.between(bounds[1], bounds[3]))
    records = list(db.scalars(query.order_by(Tree.tag)))
    ids = [tree.id for tree in records]
    observations = latest_observations(db, ids, survey_id, user.role == "viewer")
    geometries = geometry_map(db, ids, survey_id)
    output = []
    for tree in records:
        observation = observations.get(tree.id)
        item = tree_view(tree, observation, geometries.get(tree.id), survey_id)
        if condition and item["condition"] != condition:
            continue
        if review_status and (observation.status if observation else "missing") != review_status:
            continue
        if missing and observation and observation.dbh_cm is not None and observation.height_m is not None:
            continue
        if bounds and not (bounds[0] <= item["longitude"] <= bounds[2] and bounds[1] <= item["latitude"] <= bounds[3]):
            continue
        output.append(item)
    return output


@router.get("/trees/{tree_id}")
def tree_detail(tree_id: str, survey_id: str | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    tree = get_tree(db, user, tree_id)
    if survey_id:
        get_survey(db, user, survey_id, tree.site_id)
    observation = latest_observations(db, [tree.id], survey_id, user.role == "viewer").get(tree.id)
    geometry = geometry_map(db, [tree.id], survey_id).get(tree.id)
    output = tree_view(tree, observation, geometry, survey_id)
    all_obs = list(db.scalars(select(Observation).where(Observation.tree_id == tree.id).order_by(Observation.observed_at.desc(), Observation.created_at.desc())))
    output["observations"] = [serialize(row) for row in all_obs if user.role != "viewer" or row.status == "approved"]
    output["audit"] = [serialize(row) for row in db.scalars(select(AuditEvent).where(AuditEvent.tree_id == tree.id).order_by(AuditEvent.created_at.desc()).limit(500))] if user.role != "viewer" else []
    attachments = db.scalars(select(Attachment).where(Attachment.tree_id == tree.id).order_by(Attachment.created_at.desc()))
    approved_surveys = {row.survey_id for row in all_obs if row.status == "approved"}
    output["attachments"] = [{**serialize(row, {"stored_path"}), "url": f"/api/attachments/{row.id}/file"} for row in attachments if user.role != "viewer" or row.survey_id in approved_surveys]
    output["geometry_history"] = [serialize(row) for row in db.scalars(select(TreeGeometryRevision).where(TreeGeometryRevision.tree_id == tree.id).order_by(TreeGeometryRevision.created_at.desc()))]
    return output


@router.post("/trees", status_code=201)
def add_tree(data: TreeInput, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    ensure_site_access(db, user, data.site_id)
    if data.survey_id:
        get_survey(db, user, data.survey_id, data.site_id)
    if data.crown_geojson is not None and not data.survey_id:
        raise HTTPException(422, "Choose a survey to save a dated crown outline")
    if db.scalar(select(Tree.id).where(Tree.site_id == data.site_id, Tree.tag == data.tag)):
        raise HTTPException(409, "This tree tag already exists at the site")
    tree = Tree(**data.model_dump(exclude={"survey_id"}), created_by=user.id)
    db.add(tree)
    db.flush()
    if data.survey_id:
        geometry_revision(db, tree, data.survey_id, user, "Initial tree geometry", data.model_dump())
    audit(db, user, tree.site_id, "tree.created", after=serialize(tree), tree_id=tree.id)
    db.commit()
    return tree_detail(tree.id, data.survey_id, user, db)


@router.patch("/trees/{tree_id}")
def edit_tree(tree_id: str, data: TreePatch, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    tree = get_tree(db, user, tree_id, lock=True)
    check_revision(tree, data.revision)
    values = data.model_dump(exclude_unset=True, exclude={"revision", "reason", "survey_id"})
    if not values:
        raise HTTPException(422, "No changes supplied")
    if any(value is None for key, value in values.items() if key not in {"crown_geojson", "position_accuracy_m"}):
        raise HTTPException(422, "Required tree fields cannot be null")
    if "crown_geojson" in values and not data.survey_id:
        raise HTTPException(422, "Choose a survey to correct its crown outline")
    if data.survey_id:
        get_survey(db, user, data.survey_id, tree.site_id)
    if "tag" in values and db.scalar(select(Tree.id).where(Tree.site_id == tree.site_id, Tree.tag == values["tag"], Tree.id != tree.id)):
        raise HTTPException(409, "This tree tag already exists at the site")
    before = serialize(tree)
    if data.survey_id and set(values).intersection({"longitude", "latitude", "crown_geojson"}):
        geometry_revision(db, tree, data.survey_id, user, data.reason, values)
    for key, value in values.items():
        if key != "crown_geojson":
            setattr(tree, key, value)
    tree.revision += 1
    after = {**serialize(tree), "changed_fields": values, "survey_id": data.survey_id}
    audit(db, user, tree.site_id, "tree.corrected", before=before, after=after, reason=data.reason, tree_id=tree.id)
    db.commit()
    return tree_detail(tree.id, data.survey_id, user, db)


@router.post("/trees/{tree_id}/observations", status_code=201)
def add_observation(tree_id: str, data: ObservationInput, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    tree = get_tree(db, user, tree_id, lock=True)
    get_survey(db, user, data.survey_id, tree.site_id)
    if tree.archived:
        raise HTTPException(409, "Restore the archived tree before adding observations")
    if latest_observations(db, [tree.id], data.survey_id):
        raise HTTPException(409, "This tree already has an observation for this survey. Use Correct record to preserve its history.")
    observation = Observation(tree_id=tree.id, observer_id=user.id, **data.model_dump(mode="json"))
    db.add(observation)
    db.flush()
    audit(db, user, tree.site_id, "observation.created", after=serialize(observation), tree_id=tree.id)
    db.commit()
    return serialize(observation)


def editable_observation(db, user, observation_id):
    observation = db.scalar(select(Observation).where(Observation.id == observation_id).with_for_update())
    if not observation:
        raise HTTPException(404, "Observation not found")
    tree = get_tree(db, user, observation.tree_id)
    if db.scalar(select(Observation.id).where(Observation.supersedes_id == observation.id)):
        raise HTTPException(409, "This observation has a newer revision. Open the current record.")
    return observation, tree


@router.post("/observations/{observation_id}/correct", status_code=201)
def correct_observation(observation_id: str, data: ObservationCorrection, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    original, tree = editable_observation(db, user, observation_id)
    check_revision(original, data.revision)
    if user.role == "surveyor" and (original.observer_id != user.id or original.status == "approved"):
        raise HTTPException(403, "Surveyors may correct their own unapproved observations; approved records require a researcher")
    changes = data.model_dump(mode="json", exclude_unset=True, exclude={"revision", "reason"})
    if not changes:
        raise HTTPException(422, "No corrected values supplied")
    if any(value is None for key, value in changes.items() if key not in {"dbh_cm", "height_m"}):
        raise HTTPException(422, "Required observation fields cannot be null")
    values = serialize(original, {"id", "created_at", "revision", "supersedes_id", "observer_id", "status", "reviewed_by", "reviewed_at"})
    values.update(changes)
    successor = Observation(**values, revision=original.revision + 1, supersedes_id=original.id, observer_id=user.id, status="draft")
    db.add(successor)
    db.flush()
    audit(db, user, tree.site_id, "observation.corrected", before=serialize(original), after=serialize(successor), reason=data.reason, tree_id=tree.id)
    db.commit()
    return serialize(successor)


@router.post("/observations/{observation_id}/review")
def review_observation(observation_id: str, data: ReviewInput, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    observation, tree = editable_observation(db, user, observation_id)
    if data.revision is not None:
        check_revision(observation, data.revision)
    if data.status in {"approved", "changes_requested"} and user.role not in {"researcher", "admin"}:
        raise HTTPException(403, "A researcher must review observations")
    if user.role == "surveyor" and observation.observer_id != user.id:
        raise HTTPException(403, "Surveyors may submit only their own observations")
    if observation.status == "approved":
        raise HTTPException(409, "Approved observations require a correction before another review")
    if data.status == "changes_requested" and len(data.reason) < 3:
        raise HTTPException(422, "Explain the requested changes")
    if data.status == "approved" and observation.dbh_cm is None and not observation.missing_reason and observation.condition not in {"not_observed", "dead"}:
        raise HTTPException(422, "DBH is required for the Nyamplung carbon equation. Explain why it is missing before approving this observation.")
    before = serialize(observation)
    observation.status = data.status
    observation.revision += 1
    observation.reviewed_by = user.id
    observation.reviewed_at = now()
    audit(db, user, tree.site_id, "observation.reviewed", before=before, after=serialize(observation), reason=data.reason, tree_id=tree.id)
    db.commit()
    return serialize(observation)


@router.post("/observations/review-batch")
def review_observations_batch(data: BatchReviewInput, user: User = Depends(require_reviewer), db: Session = Depends(get_db)):
    """Approve a selected set of current observations atomically, optionally limited to one plot."""
    survey = get_survey(db, user, data.survey_id, data.site_id)
    superseded_ids = select(Observation.supersedes_id).where(Observation.supersedes_id.is_not(None))
    query = (
        select(Observation, Tree)
        .join(Tree, Tree.id == Observation.tree_id)
        .where(
            Observation.id.in_(data.observation_ids),
            Observation.survey_id == survey.id,
            Tree.site_id == survey.site_id,
            Observation.id.not_in(superseded_ids),
        )
        .with_for_update()
    )
    records = list(db.execute(query).all())
    if len(records) != len(data.observation_ids):
        raise HTTPException(409, "Sebagian pengukuran sudah berubah, bukan bagian survei ini, atau bukan revisi terbaru. Muat ulang daftar sebelum menyetujui.")
    if data.plot_code is not None and any((tree.plot or "") != data.plot_code for _, tree in records):
        raise HTTPException(422, "Daftar pengukuran berisi pohon dari plot yang berbeda.")

    not_reviewable = [
        tree.tag for observation, tree in records
        if observation.status not in {"draft", "submitted"}
    ]
    if not_reviewable:
        raise HTTPException(409, {"message": "Sebagian pengukuran bukan berstatus draf atau menunggu tinjauan. Muat ulang daftar sebelum menyetujui.", "trees": not_reviewable})

    missing_dbh = [
        tree.tag for observation, tree in records
        if observation.dbh_cm is None
        and not observation.missing_reason
        and observation.condition not in {"not_observed", "dead"}
    ]
    if missing_dbh:
        raise HTTPException(422, {"message": "Sebagian pengukuran belum memiliki DBH atau alasan data kosong.", "trees": missing_dbh})

    approved_at = now()
    for observation, tree in records:
        before = serialize(observation)
        observation.status = "approved"
        observation.revision += 1
        observation.reviewed_by = user.id
        observation.reviewed_at = approved_at
        audit(db, user, tree.site_id, "observation.reviewed", before=before, after=serialize(observation), reason=data.reason, tree_id=tree.id)

    db.commit()
    return {
        "survey_id": survey.id,
        "plot_code": data.plot_code,
        "approved_count": len(records),
        "observation_ids": [observation.id for observation, _ in records],
        "tree_tags": [tree.tag for _, tree in records],
        "reviewed_by": user.id,
        "reviewed_at": approved_at,
    }


@router.post("/trees/{tree_id}/attachments", status_code=201)
async def upload_attachment(tree_id: str, file: UploadFile = File(...), survey_id: str | None = Form(None), user: User = Depends(require_editor), db: Session = Depends(get_db)):
    tree = get_tree(db, user, tree_id)
    if survey_id:
        get_survey(db, user, survey_id, tree.site_id)
    content = await file.read(20 * 1024 * 1024 + 1)
    if not content or len(content) > 20 * 1024 * 1024:
        raise HTTPException(413, "Upload an image or PDF between 1 byte and 20 MB")
    if content.startswith(b"%PDF-"):
        media_type, suffix = "application/pdf", ".pdf"
    else:
        try:
            with Image.open(io.BytesIO(content)) as candidate:
                if candidate.format not in {"JPEG", "PNG", "WEBP"}:
                    raise ValueError()
                media_type = Image.MIME[candidate.format]
                suffix = {"JPEG": ".jpg", "PNG": ".png", "WEBP": ".webp"}[candidate.format]
                candidate.verify()
        except (UnidentifiedImageError, ValueError, OSError, Image.DecompressionBombError):
            raise HTTPException(422, "Evidence must be a valid JPEG, PNG, WebP image, or PDF")
    attachment_id = uid()
    relative = Path("attachments") / f"{attachment_id}{suffix}"
    target = ASSET_DIR / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(content)
    attachment = Attachment(id=attachment_id, tree_id=tree.id, survey_id=survey_id, filename=Path((file.filename or f"evidence{suffix}").replace("\\", "/")).name[:240], stored_path=relative.as_posix(), content_type=media_type, size_bytes=len(content), sha256=hashlib.sha256(content).hexdigest(), uploaded_by=user.id)
    db.add(attachment)
    db.flush()
    audit(db, user, tree.site_id, "attachment.created", after=serialize(attachment, {"stored_path"}), tree_id=tree.id)
    db.commit()
    return {**serialize(attachment, {"stored_path"}), "url": f"/api/attachments/{attachment.id}/file"}


@router.get("/attachments/{attachment_id}/file")
def attachment_file(attachment_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    attachment = db.get(Attachment, attachment_id)
    if not attachment:
        raise HTTPException(404, "Attachment not found")
    get_tree(db, user, attachment.tree_id)
    if user.role == "viewer":
        approved = db.scalar(select(Observation.id).where(Observation.tree_id == attachment.tree_id, Observation.survey_id == attachment.survey_id, Observation.status == "approved"))
        if not approved:
            raise HTTPException(403, "This evidence is not part of an approved observation")
    target = (ASSET_DIR / attachment.stored_path).resolve()
    if not target.is_relative_to(ASSET_DIR) or not target.is_file():
        raise HTTPException(404, "Evidence file is unavailable")
    return FileResponse(target, media_type=attachment.content_type, filename=attachment.filename, content_disposition_type="inline" if attachment.content_type.startswith("image/") else "attachment", headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})


@router.get("/layers")
def layers(site_id: str, survey_id: str | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    ensure_site_access(db, user, site_id)
    query = select(DatasetLayer).where(DatasetLayer.site_id == site_id)
    if survey_id:
        get_survey(db, user, survey_id, site_id)
        query = query.where(DatasetLayer.survey_id == survey_id)
    return [serialize(row) for row in db.scalars(query.order_by(DatasetLayer.created_at))]


@router.post("/layers", status_code=201)
def add_layer(data: LayerInput, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    get_survey(db, user, data.survey_id, data.site_id)
    layer = DatasetLayer(**data.model_dump(), created_by=user.id)
    db.add(layer)
    db.flush()
    audit(db, user, data.site_id, "layer.registered", after=serialize(layer))
    db.commit()
    return serialize(layer)


@router.delete("/layers/{layer_id}")
def delete_layer(layer_id: str, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    """Delete one registered raster layer without affecting other surveys."""
    layer = db.get(DatasetLayer, layer_id)
    if layer is None:
        raise HTTPException(404, "Layer tidak ditemukan.")
    ensure_site_access(db, user, layer.site_id)
    before = serialize(layer)
    db.delete(layer)
    audit(
        db,
        user,
        layer.site_id,
        "layer.deleted",
        before=before,
        after={"deleted": True, "survey_id": layer.survey_id},
        reason="Layer raster dihapus dari pemantauan terkait.",
    )
    db.commit()
    return {"ok": True, "deleted": layer_id, "survey_id": before["survey_id"]}


CSV_HEADER_ALIASES = {
    "tag": "tag",
    "kode_pohon": "tag",
    "no_pohon": "tag",
    "id_pohon": "tag",
    "tree_id": "tag",
    "kode": "tag",
    "nomor_pohon": "tag",
    "species": "species",
    "spesies": "species",
    "jenis": "species",
    "nama_jenis": "species",
    "nama_ilmiah": "species",
    "jenis_pohon": "species",
    "plot": "plot",
    "kode_plot": "plot",
    "petak": "plot",
    "plot_id": "plot",
    "longitude": "longitude",
    "lon": "longitude",
    "lng": "longitude",
    "long": "longitude",
    "bujur": "longitude",
    "x": "longitude",
    "latitude": "latitude",
    "lat": "latitude",
    "lintang": "latitude",
    "y": "latitude",
    "dbh_cm": "dbh_cm",
    "dbh": "dbh_cm",
    "diameter": "dbh_cm",
    "diameter_cm": "dbh_cm",
    "height_m": "height_m",
    "height": "height_m",
    "tinggi": "height_m",
    "tinggi_m": "height_m",
    "condition": "condition",
    "kondisi": "condition",
    "status": "condition",
    "observed_at": "observed_at",
    "tanggal": "observed_at",
    "date": "observed_at",
    "tanggal_survei": "observed_at",
    "notes": "notes",
    "catatan": "notes",
    "keterangan": "notes",
    "location_source": "location_source",
    "position_accuracy_m": "position_accuracy_m",
    "akurasi_m": "position_accuracy_m",
    "measurement_method": "measurement_method",
    "metode": "measurement_method",
    "missing_reason": "missing_reason",
    "alasan_kosong": "missing_reason",
}

CARBON_METRIC_ALIASES = {
    "carbon_kg",
    "carbon",
    "karbon",
    "stok_karbon",
    "carbon_stock",
    "carbon_stock_kg",
    "biomassa",
    "biomassa_kg",
    "agb",
    "agb_kg",
    "co2e",
    "co2e_kg",
    "wood_density",
    "kerapatan_kayu",
}

CONDITION_ALIASES = {
    "hidup": "alive",
    "alive": "alive",
    "rusak": "damaged",
    "damaged": "damaged",
    "mati": "dead",
    "dead": "dead",
    "tidak_teramati": "not_observed",
    "not_observed": "not_observed",
}

DECIMAL_COMMA_RE = re.compile(r"^-?\d+,\d+$")
NUMERIC_FIELDS = {"longitude", "latitude", "dbh_cm", "height_m", "position_accuracy_m"}
# LiDAR tree inventories cover a whole site in one file (~18,500 trees for
# Nyamplung), so a batch must hold more than a field plot sheet.
MAX_IMPORT_ROWS = 50_000


def _norm_col_key(raw: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", (raw or "").strip().lower()).strip("_")


def import_summary(batch):
    remeasure_count = sum(1 for row in batch.rows if row.get("kind") == "remeasure")
    return {"id": batch.id, "site_id": batch.site_id, "survey_id": batch.survey_id, "filename": batch.filename, "sha256": batch.sha256, "valid_rows": len(batch.rows), "row_count": len(batch.rows), "new_trees_count": len(batch.rows) - remeasure_count, "remeasure_count": remeasure_count, "observations_count": sum(1 for row in batch.rows if row.get("observation")), "carbon_input_count": sum(1 for row in batch.rows if row.get("carbon_kg") is not None), "error_count": len(batch.errors or []), "errors": batch.errors, "preview": batch.rows[:100], "status": batch.status, "created_at": batch.created_at, "committed_at": batch.committed_at, "result": batch.result}


def match_existing_tree(tag, plot, trees_by_tag):
    """Find the site tree a CSV row re-measures.

    An exact tag always wins. Imports now always prefix the plot code
    ("13-P6 (3)"), but older imports only prefixed tags that repeated within one
    file, so "P6 (3)" may be stored without its plot. Those fallbacks are only
    accepted when the stored tree belongs to the same plot.
    """
    tree = trees_by_tag.get(tag)
    if tree is not None:
        return tree
    plot = (plot or "").strip()
    if not plot:
        return None
    prefix = f"{plot}-"
    candidates = [tag[len(prefix):]] if tag.startswith(prefix) and len(tag) > len(prefix) else [f"{prefix}{tag}"]
    for candidate in candidates:
        tree = trees_by_tag.get(candidate)
        if tree is not None and (tree.plot or "").strip() == plot:
            return tree
    return None


@router.post("/imports/preview")
async def import_preview(
    file: UploadFile = File(...),
    site_id_form: str | None = Form(None, alias="site_id"),
    survey_id_form: str | None = Form(None, alias="survey_id"),
    site_id_query: str | None = Query(None, alias="site_id"),
    survey_id_query: str | None = Query(None, alias="survey_id"),
    user: User = Depends(require_editor),
    db: Session = Depends(get_db),
):
    site_id = site_id_form or site_id_query
    survey_id = survey_id_form or survey_id_query
    if not site_id or not survey_id:
        raise HTTPException(422, "Parameter site_id dan survey_id wajib dikirim.")
    get_survey(db, user, survey_id, site_id)
    content = await file.read(20 * 1024 * 1024 + 1)
    if not content or len(content) > 20 * 1024 * 1024:
        raise HTTPException(413, "Inventory imports must be between 1 byte and 20 MB")
    sha = hashlib.sha256(content).hexdigest()
    existing = db.scalar(select(ImportBatch).where(ImportBatch.site_id == site_id, ImportBatch.survey_id == survey_id, ImportBatch.sha256 == sha))
    if existing:
        if existing.status == "committed":
            return import_summary(existing)
        # An uncommitted preview may be stale (trees or observations changed
        # since), so validate the same file again instead of replaying old errors.
        db.delete(existing)
        db.flush()
    try:
        source = content.decode("utf-8-sig")
        if source.lstrip().startswith("{"):
            payload = json.loads(source)
            if payload.get("type") != "FeatureCollection" or not isinstance(payload.get("features"), list):
                raise ValueError("GeoJSON must contain a FeatureCollection")
            raw_rows = []
            for feature in payload["features"]:
                if not isinstance(feature, dict) or not isinstance(feature.get("properties"), dict):
                    raw_rows.append({"_error": "Every feature requires properties and Point geometry"})
                    continue
                row = dict(feature["properties"])
                geometry = feature.get("geometry") or {}
                coordinates = geometry.get("coordinates", [])
                if geometry.get("type") != "Point" or not isinstance(coordinates, list) or len(coordinates) < 2:
                    row["_error"] = "Inventory features require Point geometry in WGS84"
                else:
                    row["longitude"], row["latitude"] = coordinates[:2]
                raw_rows.append(row)
        else:
            first_line = source.splitlines()[0] if source.splitlines() else ""
            delimiter = max((";", ",", "\t"), key=first_line.count)
            reader = csv.DictReader(io.StringIO(source), delimiter=delimiter)
            if not reader.fieldnames:
                raise ValueError("Berkas CSV kosong atau tidak memiliki baris header.")
            mapped_headers = {_norm_col_key(h) for h in reader.fieldnames if h}
            canonical_headers = {CSV_HEADER_ALIASES.get(k, k) for k in mapped_headers}
            if not {"longitude", "latitude"}.issubset(canonical_headers):
                raise ValueError(f"Kolom koordinat longitude/latitude (atau bujur/lintang) tidak ditemukan. Header terbaca: {reader.fieldnames}")
            raw_rows = list(reader)
    except (UnicodeDecodeError, json.JSONDecodeError, ValueError, AttributeError) as error:
        raise HTTPException(422, f"Unable to read inventory: {error}")
    if len(raw_rows) > MAX_IMPORT_ROWS or not raw_rows:
        raise HTTPException(422, f"Import between 1 and {MAX_IMPORT_ROWS:,} trees per batch")
    rows, errors, seen = [], [], set()
    site_trees = list(db.scalars(select(Tree).where(Tree.site_id == site_id)))
    trees_by_tag = {tree.tag: tree for tree in site_trees}
    existing_tags = set(trees_by_tag)
    measured_this_survey = set(latest_observations(db, [tree.id for tree in site_trees], survey_id))
    remeasured_tree_ids = set()
    tree_fields = set(TreeInput.model_fields) - {"site_id", "survey_id", "crown_geojson"}
    observation_fields = set(ObservationInput.model_fields) - {"survey_id"}
    survey = db.get(Survey, survey_id)
    default_date = (survey.acquired_at if survey and survey.acquired_at else "") or date.today().isoformat()

    for index, raw in enumerate(raw_rows, start=2):
        try:
            if "_error" in raw:
                raise ValueError(raw["_error"])
            if not any(str(v or "").strip() for v in raw.values()):
                continue

            clean = {}
            carbon_extras = {}
            fallback_no = ""
            for raw_k, raw_v in raw.items():
                if raw_k is None:
                    continue
                val = str(raw_v).strip() if raw_v is not None else ""
                if not val:
                    continue
                norm_k = _norm_col_key(raw_k)
                if norm_k in {"no", "nomor", "id", "index"}:
                    fallback_no = val
                    continue
                if norm_k in CARBON_METRIC_ALIASES:
                    num_str = val.replace(",", ".") if DECIMAL_COMMA_RE.match(val) else val
                    try:
                        carbon_extras[norm_k] = float(num_str)
                    except ValueError:
                        carbon_extras[norm_k] = val
                    continue
                canonical_k = CSV_HEADER_ALIASES.get(norm_k, norm_k)
                if canonical_k in NUMERIC_FIELDS and DECIMAL_COMMA_RE.match(val):
                    val = val.replace(",", ".")
                if canonical_k == "condition":
                    val = CONDITION_ALIASES.get(_norm_col_key(val), val.lower())
                clean[canonical_k] = val

            if not clean.get("tag"):
                candidate_tag = fallback_no if (fallback_no and not fallback_no.isdigit()) else f"P-{index - 1:03d}"
                suffix = 2
                base_tag = candidate_tag
                while candidate_tag in seen or candidate_tag in existing_tags:
                    candidate_tag = f"{base_tag}-{suffix}"
                    suffix += 1
                clean["tag"] = candidate_tag

            clean.setdefault("species", "Belum teridentifikasi")

            if carbon_extras:
                extra_summary = ", ".join(f"{k}={v}" for k, v in carbon_extras.items())
                clean["notes"] = f"{clean['notes']} | {extra_summary}" if clean.get("notes") else extra_summary

            unknown = set(clean) - tree_fields - observation_fields
            if unknown:
                raise ValueError("Unrecognized columns: " + ", ".join(sorted(str(k) for k in unknown)))

            tree_data = TreeInput(site_id=site_id, survey_id=survey_id, **{key: value for key, value in clean.items() if key in tree_fields})
            if tree_data.tag in seen:
                raise ValueError(f"Duplicate tag {tree_data.tag} within this import")
            seen.add(tree_data.tag)
            match = match_existing_tree(tree_data.tag, tree_data.plot, trees_by_tag)

            has_observation = bool(set(clean).intersection(observation_fields - {"notes"})) or bool(carbon_extras)
            observation_data = None
            if has_observation:
                observed = {key: value for key, value in clean.items() if key in observation_fields}
                if not observed.get("observed_at"):
                    observed["observed_at"] = default_date
                observation_data = ObservationInput(survey_id=survey_id, **observed).model_dump(mode="json")

            if match is not None:
                # Re-measurement of a tree already registered at this site: the
                # tree's identity and position stay as they are; only a new
                # observation for this survey is recorded.
                row_plot, tree_plot = (tree_data.plot or "").strip(), (match.plot or "").strip()
                if row_plot and tree_plot and row_plot != tree_plot:
                    raise ValueError(f"Tag {tree_data.tag} sudah dipakai pohon di plot {tree_plot}, bukan plot {row_plot}")
                if match.archived:
                    raise ValueError(f"Pohon {match.tag} sudah diarsipkan; pulihkan dulu sebelum menambah pengukuran")
                if match.id in remeasured_tree_ids:
                    raise ValueError(f"Pohon {match.tag} muncul lebih dari sekali di berkas ini")
                if match.id in measured_this_survey:
                    raise ValueError(f"Pohon {match.tag} sudah punya pengukuran di survei ini; ubah lewat koreksi pengukuran")
                if observation_data is None:
                    raise ValueError(f"Pohon {match.tag} sudah terdaftar, tetapi baris ini tidak berisi data pengukuran (DBH, tinggi, atau kondisi)")
                remeasured_tree_ids.add(match.id)

            carbon_val = next((carbon_extras[k] for k in ("carbon_kg", "carbon", "karbon", "stok_karbon", "carbon_stock", "carbon_stock_kg") if isinstance(carbon_extras.get(k), (int, float))), None)
            if match is not None:
                rows.append({
                    "row": index,
                    "kind": "remeasure",
                    "tree_id": match.id,
                    "source_tag": tree_data.tag,
                    "tree": {"tag": match.tag, "plot": match.plot, "species": match.species, "longitude": match.longitude, "latitude": match.latitude},
                    "observation": observation_data,
                    "carbon_kg": carbon_val,
                })
            else:
                rows.append({
                    "row": index,
                    "kind": "new",
                    "tree": tree_data.model_dump(mode="json"),
                    "observation": observation_data,
                    "carbon_kg": carbon_val,
                })
        except (ValidationError, ValueError, TypeError) as error:
            errors.append({"row": index, "tag": str(raw.get("tag", "")), "message": str(error)[:2000]})
    batch = ImportBatch(site_id=site_id, survey_id=survey_id, filename=Path((file.filename or "inventory.csv").replace("\\", "/")).name[:240], sha256=sha, rows=rows, errors=errors, created_by=user.id)
    db.add(batch)
    db.commit()
    return import_summary(batch)


@router.post("/imports/{batch_id}/commit")
def commit_import(batch_id: str, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    batch = db.scalar(select(ImportBatch).where(ImportBatch.id == batch_id).with_for_update())
    if not batch:
        raise HTTPException(404, "Import preview not found")
    ensure_site_access(db, user, batch.site_id)
    if batch.status == "committed":
        return {**batch.result, "already_committed": True}
    if batch.errors:
        raise HTTPException(422, "Resolve all preview errors and upload the corrected file before committing")
    new_rows = [row for row in batch.rows if row.get("kind", "new") == "new"]
    remeasure_rows = [row for row in batch.rows if row.get("kind") == "remeasure"]
    tags = [row["tree"]["tag"] for row in new_rows]
    duplicates = list(db.scalars(select(Tree.tag).where(Tree.site_id == batch.site_id, Tree.tag.in_(tags)))) if tags else []
    if duplicates:
        raise HTTPException(409, {"message": "Beberapa tag pohon ditambahkan setelah pratinjau. Unggah ulang berkasnya.", "tags": duplicates})
    remeasure_ids = [row["tree_id"] for row in remeasure_rows]
    remeasure_trees = {tree.id: tree for tree in db.scalars(select(Tree).where(Tree.site_id == batch.site_id, Tree.id.in_(remeasure_ids)).with_for_update())} if remeasure_ids else {}
    stale = [row["tree"]["tag"] for row in remeasure_rows if row["tree_id"] not in remeasure_trees or remeasure_trees[row["tree_id"]].archived]
    already_measured = latest_observations(db, list(remeasure_trees), batch.survey_id)
    stale += [remeasure_trees[tree_id].tag for tree_id in already_measured]
    if stale:
        raise HTTPException(409, {"message": "Beberapa pohon berubah setelah pratinjau (dihapus, diarsipkan, atau sudah diukur di survei ini). Unggah ulang berkasnya.", "tags": stale})
    tree_ids = []
    remeasured_ids = []
    remeasure_observation_ids = []
    observation_count = 0
    for item in remeasure_rows:
        tree = remeasure_trees[item["tree_id"]]
        observation = Observation(tree_id=tree.id, observer_id=user.id, **item["observation"])
        db.add(observation)
        db.flush()
        remeasured_ids.append(tree.id)
        remeasure_observation_ids.append(observation.id)
        observation_count += 1
        audit(db, user, batch.site_id, "observation.created", after=serialize(observation), reason=f"Pengukuran ulang dari impor {batch.id}", tree_id=tree.id)
    # Insert all new trees in one flush (a LiDAR inventory can hold ~18,000
    # trees; flushing and querying per tree made the commit take minutes).
    new_trees = []
    for item in new_rows:
        values = {key: value for key, value in item["tree"].items() if key != "survey_id"}
        tree = Tree(**values, created_by=user.id)
        db.add(tree)
        new_trees.append((item, tree, values))
    if new_trees:
        db.flush()
    for item, tree, values in new_trees:
        tree_ids.append(tree.id)
        # Same record geometry_revision() writes for a tree with no prior
        # revision in this survey, without its lookup query.
        crown = values.get("crown_geojson")
        db.add(TreeGeometryRevision(tree_id=tree.id, survey_id=batch.survey_id, longitude=tree.longitude, latitude=tree.latitude, crown_geojson=crown, crown_area_m2=crown_area(crown), revision=1, actor_id=user.id, reason=f"Inventory import {batch.id}"))
        if item["observation"]:
            db.add(Observation(tree_id=tree.id, observer_id=user.id, **item["observation"]))
            observation_count += 1
        audit(db, user, batch.site_id, "tree.imported", after=serialize(tree), reason=f"Import {batch.id}", tree_id=tree.id)
    batch.status, batch.committed_at = "committed", now()
    batch.result = {"id": batch.id, "trees_created": len(tree_ids), "trees_remeasured": len(remeasured_ids), "observations_created": observation_count, "tree_ids": tree_ids, "remeasured_tree_ids": remeasured_ids, "remeasure_observation_ids": remeasure_observation_ids}
    audit(db, user, batch.site_id, "import.committed", after=batch.result)
    db.commit()
    return {**batch.result, "already_committed": False}


@router.get("/imports")
def imports(site_id: str, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    ensure_site_access(db, user, site_id)
    return [import_summary(row) for row in db.scalars(select(ImportBatch).where(ImportBatch.site_id == site_id).order_by(ImportBatch.created_at.desc()))]


@router.get("/imports/{batch_id}")
def import_detail(batch_id: str, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    batch = db.get(ImportBatch, batch_id)
    if not batch:
        raise HTTPException(404, "Riwayat impor tidak ditemukan.")
    ensure_site_access(db, user, batch.site_id)
    output = import_summary(batch)
    output["preview"] = batch.rows[:200]
    output["preview_truncated"] = len(batch.rows) > 200
    output["row_count"] = len(batch.rows)
    output["observations_count"] = sum(1 for row in batch.rows if row.get("observation"))
    output["carbon_input_count"] = sum(1 for row in batch.rows if row.get("carbon_kg") is not None)
    return output


@router.delete("/imports/{batch_id}")
def delete_import(batch_id: str, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    batch = db.scalar(select(ImportBatch).where(ImportBatch.id == batch_id).with_for_update())
    if not batch:
        raise HTTPException(404, "Riwayat impor tidak ditemukan atau sudah dihapus.")
    ensure_site_access(db, user, batch.site_id)

    tree_ids = list((batch.result or {}).get("tree_ids") or []) if batch.status == "committed" else []
    trees = list(db.scalars(select(Tree).where(Tree.id.in_(tree_ids), Tree.site_id == batch.site_id))) if tree_ids else []
    actual_tree_ids = [tree.id for tree in trees]

    if actual_tree_ids:
        # Fieldwork models are declared in fieldwork.py, which imports this module;
        # resolve its table at request time to avoid a circular module import.
        plot_tree_table = Base.metadata.tables.get("plot_tree_records")
        if plot_tree_table is not None and "tree_id" in plot_tree_table.c:
            db.execute(plot_tree_table.delete().where(plot_tree_table.c.tree_id.in_(actual_tree_ids)))

        # Preserve audit history while detaching events from trees that are being removed.
        for event in db.scalars(select(AuditEvent).where(AuditEvent.tree_id.in_(actual_tree_ids))):
            event.tree_id = None

        # Carbon estimates are tied to both a tree and its observation. Remove only
        # estimates belonging to these imported trees, then keep run history readable.
        estimate_rows = list(db.scalars(select(CarbonEstimate).where(CarbonEstimate.tree_id.in_(actual_tree_ids))))
        estimate_ids = {estimate.id for estimate in estimate_rows}
        for estimate in estimate_rows:
            db.delete(estimate)
        if estimate_ids:
            for run in db.scalars(select(CarbonRun).where(CarbonRun.site_id == batch.site_id)):
                run.estimate_ids = [estimate_id for estimate_id in (run.estimate_ids or []) if estimate_id not in estimate_ids]

        for attachment in db.scalars(select(Attachment).where(Attachment.tree_id.in_(actual_tree_ids))):
            db.delete(attachment)
        observations = list(db.scalars(select(Observation).where(Observation.tree_id.in_(actual_tree_ids))))
        # Break self-referential supersedes links before deleting observations.
        for observation in observations:
            observation.supersedes_id = None
        db.flush()
        for observation in observations:
            db.delete(observation)
        for revision in db.scalars(select(TreeGeometryRevision).where(TreeGeometryRevision.tree_id.in_(actual_tree_ids))):
            db.delete(revision)
        # The models declare no relationships, so the unit of work cannot order
        # these deletes by foreign key; remove dependants before their trees.
        db.flush()
        for tree in trees:
            db.delete(tree)

    # Re-measurements added to trees that already existed: remove only the
    # observations this import created (plus later corrections of them), and
    # keep the trees and their other surveys intact.
    remeasure_ids = set((batch.result or {}).get("remeasure_observation_ids") or []) if batch.status == "committed" else set()
    remeasure_observations = []
    if remeasure_ids:
        frontier = set(remeasure_ids)
        while frontier:
            found = list(db.scalars(select(Observation).where(Observation.id.in_(frontier) | Observation.supersedes_id.in_(frontier))))
            known = {row.id for row in remeasure_observations}
            fresh = [row for row in found if row.id not in known]
            remeasure_observations.extend(fresh)
            frontier = {row.id for row in fresh}
        remeasure_observation_ids = {row.id for row in remeasure_observations}
        remeasure_estimates = list(db.scalars(select(CarbonEstimate).where(CarbonEstimate.observation_id.in_(remeasure_observation_ids))))
        removed_estimate_ids = {estimate.id for estimate in remeasure_estimates}
        for estimate in remeasure_estimates:
            db.delete(estimate)
        if removed_estimate_ids:
            for run in db.scalars(select(CarbonRun).where(CarbonRun.site_id == batch.site_id)):
                run.estimate_ids = [estimate_id for estimate_id in (run.estimate_ids or []) if estimate_id not in removed_estimate_ids]
        for observation in remeasure_observations:
            observation.supersedes_id = None
        db.flush()
        for observation in remeasure_observations:
            db.delete(observation)
    else:
        removed_estimate_ids = set()

    observations_deleted = (len(observations) if actual_tree_ids else 0) + len(remeasure_observations)
    estimates_deleted = (len(estimate_ids) if actual_tree_ids else 0) + len(removed_estimate_ids)
    audit(db, user, batch.site_id, "import.deleted", after={"batch_id": batch.id, "filename": batch.filename, "status": batch.status, "trees_deleted": len(actual_tree_ids), "remeasurements_deleted": len(remeasure_observations)}, reason="Import batch and its imported inventory records deleted")
    db.delete(batch)
    db.commit()
    return {"id": batch_id, "trees_deleted": len(actual_tree_ids), "observations_deleted": observations_deleted, "carbon_estimates_deleted": estimates_deleted, "status": "deleted"}


def safe_csv_cell(value):
    if isinstance(value, str) and value.startswith(("=", "+", "-", "@", "\t", "\r")):
        return "'" + value
    return value


@router.get("/exports/trees")
def export_trees(site_id: str, survey_id: str | None = None, format: str = Query("csv", pattern="^(csv|geojson)$"), user: User = Depends(current_user), db: Session = Depends(get_db)):
    records = trees(site_id=site_id, survey_id=survey_id, user=user, db=db)
    properties = []
    for row in records:
        observation = row["observation"] or {}
        properties.append({"id": row["id"], "tag": row["tag"], "plot": row["plot"], "species": row["species"], "longitude": row["longitude"], "latitude": row["latitude"], "survey_id": survey_id, "observed_at": observation.get("observed_at"), "dbh_cm": observation.get("dbh_cm"), "height_m": observation.get("height_m"), "condition": row["condition"], "review_status": observation.get("status"), "observation_id": observation.get("id"), "tree_revision": row["revision"]})
    headers = {"Content-Disposition": f'attachment; filename="primestep-inventory.{format}"', "Cache-Control": "private, no-store"}
    if format == "geojson":
        return Response(json.dumps({"type": "FeatureCollection", "site_id": site_id, "survey_id": survey_id, "features": [{"type": "Feature", "geometry": {"type": "Point", "coordinates": [row["longitude"], row["latitude"]]}, "properties": row} for row in properties]}), media_type="application/geo+json", headers=headers)
    output = io.StringIO(newline="")
    fields = list(properties[0]) if properties else ["id", "tag", "longitude", "latitude"]
    writer = csv.DictWriter(output, fieldnames=fields)
    writer.writeheader()
    writer.writerows({key: safe_csv_cell(value) for key, value in row.items()} for row in properties)
    return Response(output.getvalue(), media_type="text/csv; charset=utf-8", headers=headers)


@router.get("/admin/users")
def users(user: User = Depends(require_admin), db: Session = Depends(get_db)):
    memberships = list(db.scalars(select(Membership)))
    return [{**user_view(row), "site_ids": [membership.site_id for membership in memberships if membership.user_id == row.id]} for row in db.scalars(select(User).order_by(User.name))]


@router.post("/admin/users", status_code=201)
def create_user(data: UserInput, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    if db.scalar(select(User.id).where(User.email == data.email.lower())):
        raise HTTPException(409, "This email already has an account")
    for site_id in set(data.site_ids):
        ensure_site_access(db, user, site_id)
    account = User(name=data.name, email=data.email.lower(), role=data.role, password_hash=password_hash(data.password))
    db.add(account)
    db.flush()
    for site_id in set(data.site_ids):
        db.add(Membership(user_id=account.id, site_id=site_id))
        audit(db, user, site_id, "user.created", after=user_view(account))
    db.commit()
    return {**user_view(account), "site_ids": data.site_ids}


@router.patch("/admin/users/{user_id}")
def edit_user(user_id: str, data: UserPatch, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    account = db.get(User, user_id)
    if not account:
        raise HTTPException(404, "User not found")
    if account.id == user.id and (data.active is False or data.role not in {None, "admin"}):
        raise HTTPException(409, "An administrator cannot deactivate or demote their own session")
    for site_id in set(data.site_ids or []):
        ensure_site_access(db, user, site_id)
    before = user_view(account)
    values = data.model_dump(exclude_unset=True)
    if any(value is None for value in values.values()):
        raise HTTPException(422, "Account fields cannot be null")
    if "password" in values:
        account.password_hash = password_hash(values.pop("password"))
    requested_sites = values.pop("site_ids", None)
    old_memberships = list(db.scalars(select(Membership).where(Membership.user_id == account.id)))
    if requested_sites is not None:
        for member in old_memberships:
            db.delete(member)
        db.flush()
        for site_id in set(requested_sites):
            db.add(Membership(user_id=account.id, site_id=site_id))
    for key, value in values.items():
        setattr(account, key, value)
    for session in db.scalars(select(LoginSession).where(LoginSession.user_id == account.id)):
        db.delete(session)
    for site_id in set(requested_sites or []) | {membership.site_id for membership in old_memberships}:
        audit(db, user, site_id, "user.updated", before=before, after=user_view(account))
    db.commit()
    return user_view(account)