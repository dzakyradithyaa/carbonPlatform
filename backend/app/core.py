import csv
import hashlib
import io
import json
import math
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
from sqlalchemy import func, or_, select, text
from sqlalchemy.orm import Session
from .auth import ALLOWED_ORIGINS, COOKIE_SECURE, CSRF_COOKIE, SESSION_COOKIE, check_origin, current_user, digest, ensure_site_access, password_hash, require_admin, require_editor, require_reviewer, verify_password
from .db import ASSET_DIR, get_db
from .models import Attachment, AuditEvent, DatasetLayer, ImportBatch, LoginSession, Membership, Observation, Site, Survey, Tree, TreeGeometryRevision, User, now, uid
from .schemas import LayerInput, LoginInput, ObservationCorrection, ObservationInput, ReviewInput, SiteInput, SurveyInput, SurveyPatch, TreeInput, TreePatch, UserInput, UserPatch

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


@router.get("/trees")
def trees(site_id: str, survey_id: str | None = None, q: str = "", condition: str | None = None, review_status: str | None = None, plot: str | None = None, species: str | None = None, missing: bool = False, bbox: str | None = None, include_archived: bool = False, user: User = Depends(current_user), db: Session = Depends(get_db)):
    ensure_site_access(db, user, site_id)
    if survey_id:
        get_survey(db, user, survey_id, site_id)
    query = select(Tree).where(Tree.site_id == site_id)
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
    if data.status == "approved" and (observation.dbh_cm is None or observation.height_m is None) and not observation.missing_reason and observation.condition not in {"not_observed", "dead"}:
        raise HTTPException(422, "Explain missing measurements before approving this observation")
    before = serialize(observation)
    observation.status = data.status
    observation.revision += 1
    observation.reviewed_by = user.id
    observation.reviewed_at = now()
    audit(db, user, tree.site_id, "observation.reviewed", before=before, after=serialize(observation), reason=data.reason, tree_id=tree.id)
    db.commit()
    return serialize(observation)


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


CSV_HEADER_ALIASES = {
    # Identity: a repeated tag within one plot means several measured stems of one tree.
    "tag": "tag", "kode_pohon": "tag", "no_pohon": "tag", "id_pohon": "tag",
    "tree_id": "tag", "tree_tag": "tag", "tree_no": "tag", "tree_number": "tag", "kode": "tag", "nomor_pohon": "tag", "no_individu": "tag", "nomor_individu": "tag", "id_individu": "tag",
    "species": "species", "species_name": "species", "spesies": "species", "nama_spesies": "species", "jenis": "species", "nama_jenis": "species",
    "nama_ilmiah": "species", "jenis_pohon": "species", "nama_lokal": "species",
    "plot": "plot", "plot_code": "plot", "kode_plot": "plot", "nomor_plot": "plot", "plot_number": "plot", "no_plot": "plot", "petak": "plot", "plot_id": "plot", "blok": "plot",
    # Generic No/nomor is a row number, not necessarily a stable tree tag.
    "no": "row_no", "nomor": "row_no", "row": "row_no", "row_no": "row_no", "index": "row_no",
    "stem": "stem_no", "stem_no": "stem_no", "stem_number": "stem_no", "stem_id": "stem_no", "branch_no": "stem_no", "branch_number": "stem_no", "branch_id": "stem_no",
    "no_batang": "stem_no", "nomor_batang": "stem_no", "kode_batang": "stem_no", "batang_ke": "stem_no", "no_cabang": "stem_no", "nomor_cabang": "stem_no",
    "longitude": "longitude", "lon": "longitude", "lng": "longitude", "long": "longitude",
    "bujur": "longitude", "x": "longitude", "easting": "longitude", "east": "longitude", "utm_x": "longitude",
    "latitude": "latitude", "lat": "latitude", "lintang": "latitude", "y": "latitude",
    "northing": "latitude", "north": "latitude", "utm_y": "latitude",
    "dbh_cm": "dbh_cm", "dbh": "dbh_cm", "diameter": "dbh_cm", "diameter_cm": "dbh_cm",
    "diameter_batang": "dbh_cm", "diameter_batang_cm": "dbh_cm",
    "circumference_cm": "circumference_cm", "keliling": "circumference_cm", "keliling_cm": "circumference_cm",
    "keliling_batang": "circumference_cm", "cbh": "circumference_cm", "cbh_cm": "circumference_cm",
    "girth": "circumference_cm", "girth_cm": "circumference_cm",
    # Plot-local offsets are intentionally distinct from GPS X/Y.
    "x_m": "x_m", "posisi_x_m": "x_m", "offset_x_m": "x_m", "jarak_x_m": "x_m",
    "y_m": "y_m", "posisi_y_m": "y_m", "offset_y_m": "y_m", "jarak_y_m": "y_m",
    "plot_longitude": "plot_longitude", "plot_lon": "plot_longitude", "bujur_plot": "plot_longitude",
    "plot_latitude": "plot_latitude", "plot_lat": "plot_latitude", "lintang_plot": "plot_latitude",
    "plot_coordinate_x": "plot_coordinate_x", "plot_x": "plot_coordinate_x", "easting_plot": "plot_coordinate_x",
    "plot_coordinate_y": "plot_coordinate_y", "plot_y": "plot_coordinate_y", "northing_plot": "plot_coordinate_y",
    "plot_coordinate_crs": "plot_coordinate_crs", "plot_crs": "plot_coordinate_crs", "crs_plot": "plot_coordinate_crs",
    "plot_bearing_deg": "plot_bearing_deg", "bearing_deg": "plot_bearing_deg", "azimuth_plot": "plot_bearing_deg",
    "height_m": "height_m", "height": "height_m", "tinggi": "height_m", "tinggi_m": "height_m",
    "condition": "condition", "kondisi": "condition", "status": "condition",
    "observed_at": "observed_at", "tanggal": "observed_at", "date": "observed_at", "tanggal_survei": "observed_at",
    "notes": "notes", "catatan": "notes", "keterangan": "notes",
    "location_source": "location_source", "position_accuracy_m": "position_accuracy_m", "akurasi_m": "position_accuracy_m",
    "measurement_method": "measurement_method", "metode": "measurement_method",
    "missing_reason": "missing_reason", "alasan_kosong": "missing_reason",
}

CARBON_METRIC_ALIASES = {
    "carbon_kg", "carbon", "karbon", "stok_karbon", "carbon_stock", "carbon_stock_kg",
    "biomassa", "biomassa_kg", "agb", "agb_kg", "co2e", "co2e_kg", "wood_density", "kerapatan_kayu",
}
CONDITION_ALIASES = {
    "hidup": "alive", "alive": "alive", "rusak": "damaged", "damaged": "damaged",
    "mati": "dead", "dead": "dead", "tidak_teramati": "not_observed", "not_observed": "not_observed",
}
DECIMAL_COMMA_RE = re.compile(r"^-?\d+,\d+$")
NUMERIC_FIELDS = {
    "longitude", "latitude", "dbh_cm", "circumference_cm", "height_m", "position_accuracy_m",
    "x_m", "y_m", "plot_longitude", "plot_latitude", "plot_coordinate_x", "plot_coordinate_y", "plot_bearing_deg",
}
IMPORT_METADATA_FIELDS = {"row_no", "stem_no", "plot_longitude", "plot_latitude", "plot_coordinate_x", "plot_coordinate_y", "plot_coordinate_crs", "plot_bearing_deg", "x_m", "y_m", "circumference_cm"}


def _norm_col_key(raw: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", (raw or "").strip().lower()).strip("_")


def _number(value, field):
    if value in (None, ""):
        return None
    try:
        number = float(str(value).replace(",", "."))
    except (TypeError, ValueError):
        raise ValueError(f"Kolom {field} harus berupa angka")
    if not math.isfinite(number):
        raise ValueError(f"Kolom {field} harus berupa angka terbatas")
    return number


def import_summary(batch):
    source_rows = sum(len(row.get("source_rows", [])) or 1 for row in batch.rows)
    return {
        "id": batch.id, "filename": batch.filename, "valid_rows": len(batch.rows),
        "source_rows": source_rows,
        "plots_count": len({row.get("plot", {}).get("code") for row in batch.rows if row.get("plot")}),
        "stems_count": sum(row.get("stems_count", 1) for row in batch.rows),
        "errors": batch.errors, "preview": batch.rows[:100], "status": batch.status, "result": batch.result,
    }


@router.post("/imports/preview")
async def import_preview(
    file: UploadFile = File(...),
    site_id_form: str | None = Form(None, alias="site_id"),
    survey_id_form: str | None = Form(None, alias="survey_id"),
    source_filename: str | None = Form(None, alias="source_filename"),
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
        return import_summary(existing)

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
            raw_rows = list(reader)
    except (UnicodeDecodeError, json.JSONDecodeError, ValueError, AttributeError) as error:
        raise HTTPException(422, f"Unable to read inventory: {error}")
    if len(raw_rows) > 10000 or not raw_rows:
        raise HTTPException(422, "Import between 1 and 10,000 source rows per batch")

    from .fieldwork import SamplePlot, to_wgs84, tree_position

    survey = db.get(Survey, survey_id)
    default_date = (survey.acquired_at if survey and survey.acquired_at else "") or date.today().isoformat()
    tree_fields = set(TreeInput.model_fields) - {"site_id", "survey_id", "crown_geojson"}
    existing_tags = {tag.casefold() for tag in db.scalars(select(Tree.tag).where(Tree.site_id == site_id))}
    errors: list[dict] = []
    grouped: dict[tuple[str, str], list[dict]] = {}
    groups_by_tag: dict[str, set[str]] = {}
    carbon_columns_seen = False
    existing_plots = {
        plot.code.casefold(): plot
        for plot in db.scalars(select(SamplePlot).where(SamplePlot.site_id == site_id, SamplePlot.survey_id == survey_id))
    }

    for index, raw in enumerate(raw_rows, start=2):
        try:
            if "_error" in raw:
                raise ValueError(raw["_error"])
            if not any(str(value or "").strip() for value in raw.values()):
                continue
            clean: dict[str, object] = {}
            fallback_no = ""
            for raw_key, raw_value in raw.items():
                if raw_key is None:
                    continue
                value = str(raw_value).strip() if raw_value is not None else ""
                if not value:
                    continue
                key = _norm_col_key(raw_key)
                if key in {"no", "nomor", "row", "row_no", "index"}:
                    fallback_no = value
                    continue
                if key in CARBON_METRIC_ALIASES:
                    carbon_columns_seen = True
                    continue  # Imported carbon/AGB values are never treated as a calculation.
                canonical = CSV_HEADER_ALIASES.get(key, key)
                if canonical in NUMERIC_FIELDS:
                    value = _number(value, canonical)
                    if value is None:
                        continue
                if canonical == "condition":
                    value = CONDITION_ALIASES.get(_norm_col_key(value), str(value).lower())
                clean[canonical] = value

            plot_code = str(clean.get("plot") or "").strip()
            if plot_code:
                plot_code = re.sub(r"[^A-Za-z0-9._-]+", "-", plot_code).strip("-._")[:40]
                if not plot_code:
                    raise ValueError("Kode plot tidak valid")
                clean["plot"] = plot_code
            existing_plot = existing_plots.get(plot_code.casefold()) if plot_code else None
            if existing_plot:
                # Use the saved spelling and orientation for an existing plot.
                plot_code = existing_plot.code
                clean["plot"] = plot_code
            explicit_bearing = clean.get("plot_bearing_deg")
            plot_bearing = (
                float(explicit_bearing) if explicit_bearing is not None
                else float(existing_plot.bearing_deg) if existing_plot else None
            )
            if plot_bearing is not None and not (0 <= plot_bearing < 360):
                raise ValueError("Arah sumbu plot harus berada pada rentang 0 sampai kurang dari 360 derajat")
            if existing_plot and explicit_bearing is not None and abs(float(plot_bearing) - float(existing_plot.bearing_deg)) > 0.01:
                raise ValueError(f"Arah sumbu plot {plot_code} berbeda dari data plot yang sudah tersimpan. Samakan bearing atau koreksi plot terlebih dahulu.")
            plot_spatial_fields = (
                "x_m", "y_m", "plot_longitude", "plot_latitude",
                "plot_coordinate_x", "plot_coordinate_y", "plot_bearing_deg",
            )
            if not plot_code and any(clean.get(field) is not None for field in plot_spatial_fields):
                raise ValueError("Kode plot wajib diisi untuk menyimpan origin atau posisi lokal pohon.")
            tag = str(clean.get("tag") or "").strip()
            if not tag:
                candidate = f"{plot_code}-P-{index - 1:03d}" if plot_code else f"P-{index - 1:03d}"
                tag = candidate[:80]
                clean["tag"] = tag
            if not tag:
                raise ValueError("Tag/kode pohon tidak dapat ditentukan")

            # Validate paired coordinates before grouping.
            if (clean.get("longitude") is None) != (clean.get("latitude") is None):
                raise ValueError("Koordinat pohon harus berisi longitude dan latitude sekaligus")
            if (clean.get("x_m") is None) != (clean.get("y_m") is None):
                raise ValueError("Posisi lokal pohon harus berisi x_m dan y_m sekaligus")
            if (clean.get("plot_longitude") is None) != (clean.get("plot_latitude") is None):
                raise ValueError("Koordinat GPS plot harus berisi plot_longitude dan plot_latitude sekaligus")
            if (clean.get("plot_coordinate_x") is None) != (clean.get("plot_coordinate_y") is None):
                raise ValueError("Koordinat X/Y plot harus diisi berpasangan")
            if clean.get("plot_longitude") is not None and clean.get("plot_coordinate_x") is not None:
                raise ValueError("Gunakan koordinat WGS84 plot atau koordinat CRS plot, jangan keduanya sekaligus")

            if clean.get("plot_longitude") is not None:
                plot_lon = float(clean["plot_longitude"])
                plot_lat = float(clean["plot_latitude"])
                if not (-180 <= plot_lon <= 180 and -90 <= plot_lat <= 90):
                    raise ValueError("Koordinat WGS84 plot berada di luar rentang longitude/latitude")
                plot_crs = "EPSG:4326"
                plot_x, plot_y = plot_lon, plot_lat
            elif clean.get("plot_coordinate_x") is not None:
                plot_crs = str(clean.get("plot_coordinate_crs") or "EPSG:4326").upper()
                plot_x, plot_y = float(clean["plot_coordinate_x"]), float(clean["plot_coordinate_y"])
                plot_lon, plot_lat = to_wgs84(plot_crs, plot_x, plot_y)
            else:
                # If plots were created beforehand in the Fieldwork page, use
                # their stored origin to convert imported local x/y offsets.
                if existing_plot and existing_plot.longitude is not None and existing_plot.latitude is not None:
                    plot_lon, plot_lat = existing_plot.longitude, existing_plot.latitude
                    plot_crs = existing_plot.coordinate_crs or "EPSG:4326"
                    plot_x, plot_y = existing_plot.coordinate_x, existing_plot.coordinate_y
                else:
                    plot_crs = str(clean.get("plot_coordinate_crs") or "EPSG:4326").upper()
                    plot_x = plot_y = plot_lon = plot_lat = None

            if existing_plot and existing_plot.longitude is not None and plot_lon is not None:
                if abs(existing_plot.longitude - plot_lon) > 1e-7 or abs(existing_plot.latitude - plot_lat) > 1e-7:
                    raise ValueError(f"Koordinat origin pada file berbeda dari plot {plot_code} yang sudah tersimpan. Koreksi koordinat plot terlebih dahulu atau samakan koordinat sumber.")

            if clean.get("longitude") is not None:
                longitude, latitude = float(clean["longitude"]), float(clean["latitude"])
                if not (-180 <= longitude <= 180 and -90 <= latitude <= 90):
                    raise ValueError("Koordinat pohon harus WGS84. Ubah koordinat UTM menjadi longitude/latitude terlebih dahulu.")
                if longitude == 0 and latitude == 0:
                    raise ValueError("Koordinat pohon (0, 0) tidak dianggap sebagai lokasi valid")
            elif plot_lon is not None and clean.get("x_m") is not None:
                holder = type("PlotPosition", (), {
                    "longitude": plot_lon, "latitude": plot_lat,
                    "bearing_deg": plot_bearing if plot_bearing is not None else 90.0,
                })()
                longitude, latitude = tree_position(holder, float(clean["x_m"]), float(clean["y_m"]))
            else:
                # Multi-stem spreadsheets often fill the tree's position on
                # only one of its stem rows. Resolve the shared tree position
                # after rows with the same plot + tag have been grouped.
                longitude = latitude = None

            dbh = _number(clean.get("dbh_cm"), "dbh_cm")
            circumference = _number(clean.get("circumference_cm"), "circumference_cm")
            if circumference is not None:
                if circumference <= 0 or circumference > 3200:
                    raise ValueError("Keliling batang harus lebih besar dari 0 dan maksimal 3200 cm")
                derived_dbh = circumference / math.pi
                if dbh is not None and abs(derived_dbh - dbh) > 1:
                    raise ValueError(f"DBH {dbh:g} cm tidak sesuai dengan keliling {circumference:g} cm (K/π = {derived_dbh:g} cm)")
                if dbh is None:
                    dbh = derived_dbh
            if dbh is not None and not (0 < dbh <= 1000):
                raise ValueError("DBH harus lebih besar dari 0 dan maksimal 1000 cm")

            if clean.get("x_m") is not None and not (0 <= float(clean["x_m"]) <= 1000 and 0 <= float(clean["y_m"]) <= 1000):
                raise ValueError("Posisi lokal x_m/y_m harus berada pada rentang 0 sampai 1000 meter")
            clean["longitude"], clean["latitude"] = longitude, latitude
            clean["tag"] = tag
            clean["species"] = str(clean.get("species") or "").strip()
            clean["_dbh_resolved"] = dbh
            clean["_circumference"] = circumference
            clean["_plot_position"] = {
                "code": plot_code,
                "longitude": plot_lon,
                "latitude": plot_lat,
                "coordinate_crs": plot_crs,
                "coordinate_x": plot_x,
                "coordinate_y": plot_y,
                "bearing_deg": plot_bearing,
            } if plot_code else None
            key = (plot_code.casefold(), tag.casefold())
            grouped.setdefault(key, []).append({"row": index, "data": clean})
            groups_by_tag.setdefault(tag.casefold(), set()).add(plot_code.casefold())
        except (ValidationError, ValueError, TypeError) as error:
            errors.append({"row": index, "tag": str(raw.get("tag", "")), "message": str(error)[:2000]})

    # A site-level tree tag is unique. Repeated tags in one plot are stems;
    # the same tag in different plots is ambiguous and must be corrected.
    for (_, tag_key), items in grouped.items():
        plots_for_tag = groups_by_tag.get(tag_key, set())
        if len(plots_for_tag) > 1:
            for item in items:
                errors.append({"row": item["row"], "tag": item["data"]["tag"], "message": "Tag yang sama ditemukan pada beberapa plot. Berikan kode pohon unik untuk setiap plot; baris berulang dalam satu plot akan digabung sebagai beberapa batang."})

    rows = []
    plot_metadata: dict[str, dict] = {}
    for (plot_key, tag_key), items in grouped.items():
        try:
            first = items[0]["data"]
            plot_code = first.get("plot") or ""
            if tag_key in existing_tags:
                raise ValueError(f"Tag {first['tag']} sudah ada di situs; gunakan koreksi pengamatan untuk pohon yang sudah terdaftar")
            # Shared tree-level attributes may be entered once and left blank
            # on its other stem rows. Merge non-empty values, but reject real
            # conflicts instead of silently selecting one measurement.
            shared_fields = ("condition", "observed_at", "height_m", "longitude", "latitude", "x_m", "y_m", "measurement_method", "missing_reason")
            for field in shared_fields:
                values = [item["data"].get(field) for item in items if item["data"].get(field) not in (None, "")]
                distinct = {str(value) for value in values}
                if len(distinct) > 1:
                    raise ValueError(f"Nilai {field} untuk satu pohon berbeda antarbatang")
                if values:
                    first[field] = values[0]

            species_values = {
                str(item["data"].get("species") or "").strip()
                for item in items if str(item["data"].get("species") or "").strip()
            }
            if len(species_values) > 1:
                raise ValueError("Nama spesies untuk satu pohon berbeda antarbatang. Samakan spesies sebelum menyimpan.")
            resolved_species = next(iter(species_values), "Belum teridentifikasi")
            first["species"] = resolved_species

            if len(items) > 1 and any(item["data"].get("_dbh_resolved") is None for item in items):
                raise ValueError("Setiap baris yang merepresentasikan batang harus memiliki DBH atau keliling batang. Lengkapi diameter batang sebelum menyimpan.")

            position_values = [
                item["data"].get("_plot_position") for item in items
                if item["data"].get("_plot_position") is not None
            ]
            origin_values = [position for position in position_values if position.get("longitude") is not None]
            if position_values:
                origin_reference = dict(origin_values[0] if origin_values else position_values[0])
                for position in position_values:
                    if origin_reference.get("longitude") is not None and position.get("longitude") is not None:
                        if abs(float(position["longitude"]) - float(origin_reference["longitude"])) > 1e-7 or abs(float(position["latitude"]) - float(origin_reference["latitude"])) > 1e-7:
                            raise ValueError("Koordinat origin plot berbeda antarbaris untuk kode plot yang sama")
                    candidate_bearing = position.get("bearing_deg")
                    reference_bearing = origin_reference.get("bearing_deg")
                    if candidate_bearing is not None and reference_bearing is not None and abs(float(candidate_bearing) - float(reference_bearing)) > 0.01:
                        raise ValueError("Arah sumbu origin plot berbeda antarbaris untuk kode plot yang sama")
                    if reference_bearing is None and candidate_bearing is not None:
                        origin_reference["bearing_deg"] = candidate_bearing
                first["_plot_position"] = origin_reference
            elif first.get("_plot_position") is None and plot_code:
                first["_plot_position"] = None

            if first.get("longitude") is None or first.get("latitude") is None:
                plot_origin = first.get("_plot_position") or {}
                if plot_origin.get("longitude") is not None and first.get("x_m") is not None and first.get("y_m") is not None:
                    holder = type("PlotPosition", (), {
                        "longitude": plot_origin["longitude"],
                        "latitude": plot_origin["latitude"],
                        "bearing_deg": float(plot_origin.get("bearing_deg") if plot_origin.get("bearing_deg") is not None else 90.0),
                    })()
                    first["longitude"], first["latitude"] = tree_position(holder, float(first["x_m"]), float(first["y_m"]))
                else:
                    raise ValueError("Lokasi pohon belum tersedia. Isi GPS pohon, atau GPS/origin plot bersama x_m dan y_m.")

            stem_labels = [str(item["data"].get("stem_no") or "").strip().casefold() for item in items]
            explicit_stem_labels = [label for label in stem_labels if label]
            if len(explicit_stem_labels) != len(set(explicit_stem_labels)):
                raise ValueError("Nomor batang yang sama tercatat lebih dari sekali pada satu pohon. Periksa duplikasi baris sumber.")

            diameters = []
            for stem_index, item in enumerate(items, start=1):
                data = item["data"]
                diameter = data.get("_dbh_resolved")
                if diameter is not None:
                    stem_label = str(data.get("stem_no") or f"Batang {stem_index}")
                    diameters.append({"label": stem_label, "diameter_cm": round(float(diameter), 4)})

            dbh_equivalent = math.sqrt(sum(branch["diameter_cm"] ** 2 for branch in diameters)) if diameters else None
            has_branch_structure = len(items) > 1 or any(item["data"].get("stem_no") for item in items)
            observation_data = None
            has_observation = any(
                item["data"].get(field) not in (None, "")
                for item in items
                for field in ("_dbh_resolved", "height_m", "condition", "observed_at", "notes", "measurement_method", "missing_reason")
            )
            if has_observation:
                notes = list(dict.fromkeys(str(item["data"].get("notes", "")).strip() for item in items if item["data"].get("notes")))
                observed = {
                    "observed_at": first.get("observed_at") or default_date,
                    "dbh_cm": round(dbh_equivalent, 4) if dbh_equivalent is not None else None,
                    "branches": diameters if has_branch_structure else [],
                    "height_m": first.get("height_m"),
                    "condition": first.get("condition") or "unknown",
                    "notes": " | ".join(notes),
                    "measurement_method": first.get("measurement_method") or ("multi_stem_field_measurement" if has_branch_structure else "field_measurement"),
                    "missing_reason": first.get("missing_reason") or "",
                }
                observation_data = ObservationInput(survey_id=survey_id, **observed).model_dump(mode="json")

            plot_position = first.get("_plot_position")
            if plot_code:
                prior = plot_metadata.get(plot_key)
                if prior and plot_position:
                    if prior.get("longitude") is not None and plot_position.get("longitude") is not None:
                        if abs(prior["longitude"] - plot_position["longitude"]) > 1e-7 or abs(prior["latitude"] - plot_position["latitude"]) > 1e-7:
                            raise ValueError("Satu kode plot memiliki lebih dari satu koordinat origin")
                    prior_bearing, candidate_bearing = prior.get("bearing_deg"), plot_position.get("bearing_deg")
                    if prior_bearing is not None and candidate_bearing is not None and abs(float(prior_bearing) - float(candidate_bearing)) > 0.01:
                        raise ValueError("Satu kode plot memiliki lebih dari satu arah sumbu")
                    if prior.get("longitude") is None and plot_position.get("longitude") is not None:
                        plot_metadata[plot_key] = dict(plot_position)
                    elif prior.get("bearing_deg") is None and candidate_bearing is not None:
                        prior["bearing_deg"] = candidate_bearing
                elif prior is None:
                    plot_metadata[plot_key] = plot_position or {"code": plot_code, "longitude": None, "latitude": None, "coordinate_crs": "EPSG:4326", "coordinate_x": None, "coordinate_y": None, "bearing_deg": None}

            tree_clean = {key: first[key] for key in tree_fields if key in first}
            tree_clean.update({"site_id": site_id, "tag": first["tag"], "plot": plot_code, "longitude": float(first["longitude"]), "latitude": float(first["latitude"])})
            tree_data = TreeInput(**tree_clean).model_dump(mode="json")
            local_x, local_y = first.get("x_m"), first.get("y_m")
            plot_preview = {"code": plot_code, **(plot_position or {})} if plot_code else None
            rows.append({
                "row": min(item["row"] for item in items), "source_rows": [item["row"] for item in items],
                "tree": tree_data, "observation": observation_data, "plot": plot_preview,
                "plot_position": {"x_m": local_x, "y_m": local_y}, "stems": diameters,
                "stems_count": len(items),
            })
        except (ValidationError, ValueError, TypeError) as error:
            for item in items:
                errors.append({"row": item["row"], "tag": str(item["data"].get("tag", "")), "message": str(error)[:2000]})

    # Consolidate plot origin metadata across all trees in each plot. This also
    # catches conflicting origins before anything is committed.
    rows_by_plot: dict[str, list[dict]] = {}
    for row in rows:
        if row.get("plot") and row["plot"].get("code"):
            rows_by_plot.setdefault(row["plot"]["code"].casefold(), []).append(row)
    for _, plot_rows in rows_by_plot.items():
        with_origin = [row["plot"] for row in plot_rows if row["plot"].get("longitude") is not None]
        reference = dict(with_origin[0] if with_origin else plot_rows[0]["plot"])
        coordinate_conflict = any(
            abs(float(item["longitude"]) - float(reference["longitude"])) > 1e-7
            or abs(float(item["latitude"]) - float(reference["latitude"])) > 1e-7
            for item in with_origin[1:]
        ) if with_origin else False
        candidate_bearings = [row["plot"].get("bearing_deg") for row in plot_rows if row["plot"].get("bearing_deg") is not None]
        bearing_conflict = any(abs(float(value) - float(candidate_bearings[0])) > 0.01 for value in candidate_bearings[1:]) if candidate_bearings else False
        if coordinate_conflict or bearing_conflict:
            message = (
                "Koordinat origin atau arah sumbu untuk satu kode plot berbeda antarbaris. "
                "Samakan metadata plot sebelum menyimpan."
            )
            for row in plot_rows:
                errors.append({"row": row["row"], "tag": row["tree"]["tag"], "message": message})
        else:
            if reference.get("bearing_deg") is None and candidate_bearings:
                reference["bearing_deg"] = candidate_bearings[0]
            for row in plot_rows:
                row["plot"] = dict(reference)

    # Include a clear note in the preview rather than interpreting old carbon
    # columns as a computed output or saving them as authoritative estimates.
    if carbon_columns_seen and rows:
        rows[0]["import_note"] = "Kolom biomassa/AGB/karbon pada file sumber tidak dihitung atau disimpan sebagai hasil analisis. Gunakan halaman Analisis Karbon untuk menjalankan model yang dipilih."

    source_name = source_filename or file.filename or "inventory.csv"
    safe_source_name = Path(source_name.replace("\\", "/")).name[:240]
    batch = ImportBatch(site_id=site_id, survey_id=survey_id, filename=safe_source_name, sha256=sha, rows=rows, errors=errors, created_by=user.id)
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

    from .fieldwork import PLOT_DESIGN, PlotTreeRecord, SamplePlot

    tags = [row["tree"]["tag"] for row in batch.rows]
    duplicates = list(db.scalars(select(Tree.tag).where(Tree.site_id == batch.site_id, Tree.tag.in_(tags))))
    if duplicates:
        raise HTTPException(409, {"message": "Some tree tags were added after preview. Upload a revised file.", "tags": duplicates})

    plot_codes = {row["plot"]["code"] for row in batch.rows if row.get("plot") and row["plot"].get("code")}
    plots = {plot.code: plot for plot in db.scalars(select(SamplePlot).where(SamplePlot.survey_id == batch.survey_id, SamplePlot.code.in_(plot_codes)))} if plot_codes else {}
    for code in sorted(plot_codes):
        source_plot = next(row["plot"] for row in batch.rows if row.get("plot") and row["plot"]["code"] == code)
        if code in plots:
            existing_plot = plots[code]
            if existing_plot.longitude is None and source_plot.get("longitude") is not None:
                existing_plot.coordinate_crs = source_plot.get("coordinate_crs") or "EPSG:4326"
                existing_plot.coordinate_x = source_plot.get("coordinate_x")
                existing_plot.coordinate_y = source_plot.get("coordinate_y")
                existing_plot.longitude = source_plot.get("longitude")
                existing_plot.latitude = source_plot.get("latitude")
                existing_plot.bearing_deg = source_plot.get("bearing_deg") if source_plot.get("bearing_deg") is not None else existing_plot.bearing_deg
                existing_plot.revision += 1
                audit(db, user, batch.site_id, "plot.corrected", after=serialize(existing_plot), reason=f"Plot origin imported in batch {batch.id}")
            continue
        plot = SamplePlot(
            site_id=batch.site_id, survey_id=batch.survey_id, code=code, name=code,
            status="in_progress", coordinate_crs=source_plot.get("coordinate_crs") or "EPSG:4326",
            coordinate_x=source_plot.get("coordinate_x"), coordinate_y=source_plot.get("coordinate_y"),
            longitude=source_plot.get("longitude"), latitude=source_plot.get("latitude"),
            bearing_deg=source_plot.get("bearing_deg") if source_plot.get("bearing_deg") is not None else 90.0,
            design=dict(PLOT_DESIGN), created_by=user.id,
        )
        db.add(plot)
        db.flush()
        plots[code] = plot
        audit(db, user, batch.site_id, "plot.created", after=serialize(plot), reason=f"Inventory import {batch.id}")

    next_rows: dict[str, int] = {}
    tree_ids, plot_record_ids = [], []
    observation_count = 0
    for item in batch.rows:
        values = {key: value for key, value in item["tree"].items() if key != "survey_id"}
        tree = Tree(**values, created_by=user.id)
        db.add(tree)
        db.flush()
        tree_ids.append(tree.id)
        geometry_revision(db, tree, batch.survey_id, user, f"Inventory import {batch.id}", values)
        observation = None
        if item.get("observation"):
            observation = Observation(tree_id=tree.id, observer_id=user.id, **item["observation"])
            db.add(observation)
            db.flush()
            observation_count += 1
        plot_info = item.get("plot") or {}
        plot_code = plot_info.get("code")
        if plot_code and plot_code in plots:
            plot = plots[plot_code]
            next_no = next_rows.get(plot.id)
            if next_no is None:
                next_no = (db.scalar(select(func.max(PlotTreeRecord.row_no)).where(PlotTreeRecord.plot_id == plot.id)) or 0) + 1
            next_rows[plot.id] = next_no + 1
            position = item.get("plot_position") or {}
            stems = item.get("stems") or []
            circumference = stems[0].get("circumference_cm") if len(stems) == 1 else None
            record = PlotTreeRecord(
                plot_id=plot.id, tree_id=tree.id, created_tree=True, row_no=next_no,
                x_m=position.get("x_m"), y_m=position.get("y_m"), circumference_cm=circumference,
                height_method="range_finder" if item.get("observation") and item["observation"].get("height_m") is not None else "not_measured",
                created_by=user.id,
            )
            db.add(record)
            db.flush()
            plot_record_ids.append(record.id)
            if plot.status == "planned":
                plot.status = "in_progress"
            audit(db, user, batch.site_id, "plot_tree.recorded", after={**serialize(record), "observation_id": observation.id if observation else None}, reason=f"Inventory import {batch.id}", tree_id=tree.id)
        audit(db, user, batch.site_id, "tree.imported", after=serialize(tree), reason=f"Import {batch.id}", tree_id=tree.id)

    batch.status, batch.committed_at = "committed", now()
    batch.result = {
        "id": batch.id, "trees_created": len(tree_ids), "observations_created": observation_count,
        "plots_created_or_linked": len(plot_codes), "plot_records_created": len(plot_record_ids),
        "tree_ids": tree_ids, "plot_record_ids": plot_record_ids,
    }
    audit(db, user, batch.site_id, "import.committed", after=batch.result)
    db.commit()
    return {**batch.result, "already_committed": False}


@router.get("/imports")
def imports(site_id: str, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    ensure_site_access(db, user, site_id)
    return [import_summary(row) for row in db.scalars(select(ImportBatch).where(ImportBatch.site_id == site_id).order_by(ImportBatch.created_at.desc()))]


@router.delete("/imports/{batch_id}")
def delete_import(batch_id: str, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    """Delete one import batch and only the inventory records created by that batch.

    Preview batches are removed without touching inventory. For committed batches,
    the stored tree_ids are the ownership boundary; we never infer ownership from
    tags because tags may have been edited after import.
    """
    batch = db.scalar(select(ImportBatch).where(ImportBatch.id == batch_id).with_for_update())
    if not batch:
        raise HTTPException(404, "Riwayat impor tidak ditemukan")
    ensure_site_access(db, user, batch.site_id)

    tree_ids = []
    if batch.status == "committed":
        result = batch.result or {}
        tree_ids = list(dict.fromkeys(str(value) for value in (result.get("tree_ids") or []) if value))
        if not tree_ids:
            raise HTTPException(
                409,
                "Batch impor ini berstatus tersimpan, tetapi tidak memiliki daftar ID pohon. Data tidak dihapus agar pohon lain tidak ikut terhapus.",
            )

        # Only delete trees that still belong to the same site. Missing IDs are
        # tolerated so a partially cleaned batch can still be removed safely.
        trees_to_delete = list(db.scalars(
            select(Tree).where(Tree.id.in_(tree_ids), Tree.site_id == batch.site_id).with_for_update()
        ))
        actual_tree_ids = [tree.id for tree in trees_to_delete]

        if actual_tree_ids:
            # Carbon estimates are retained as scientific records and may be
            # referenced by approved baselines/reports. Refuse destructive cleanup
            # once carbon analysis has been run for these trees.
            from .carbon_models import CarbonEstimate
            estimate_count = db.scalar(
                select(func.count(CarbonEstimate.id)).where(CarbonEstimate.tree_id.in_(actual_tree_ids))
            ) or 0
            if estimate_count:
                raise HTTPException(
                    409,
                    "Sebagian pohon dari batch ini sudah memiliki hasil Analisis Karbon. Hapus batch dibatalkan agar hasil dan riwayat ilmiah tidak rusak.",
                )

            from .fieldwork import PlotTreeRecord
            db.query(PlotTreeRecord).filter(PlotTreeRecord.tree_id.in_(actual_tree_ids)).delete(synchronize_session=False)

            # Attachments have files outside the database. Save paths for cleanup
            # after the transaction commits successfully.
            attachment_rows = list(db.scalars(
                select(Attachment).where(Attachment.tree_id.in_(actual_tree_ids))
            ))
            attachment_paths = [row.stored_path for row in attachment_rows]
            for attachment in attachment_rows:
                db.delete(attachment)

            # Observation corrections form a self-referencing chain. Delete newest
            # revisions first so each successor is removed before its predecessor.
            observation_rows = list(db.scalars(
                select(Observation)
                .where(Observation.tree_id.in_(actual_tree_ids))
                .order_by(Observation.revision.desc(), Observation.created_at.desc())
            ))
            # Break the self-referencing correction links first. This is safe
            # because the whole observation chain is being removed as one batch.
            for observation in observation_rows:
                if observation.supersedes_id is not None:
                    observation.supersedes_id = None
            db.flush()
            for observation in observation_rows:
                db.delete(observation)
            db.flush()

            db.query(TreeGeometryRevision).filter(
                TreeGeometryRevision.tree_id.in_(actual_tree_ids)
            ).delete(synchronize_session=False)

            # Preserve audit history, but detach its optional tree foreign key.
            for event in db.scalars(select(AuditEvent).where(AuditEvent.tree_id.in_(actual_tree_ids))):
                event.tree_id = None

            for tree in trees_to_delete:
                db.delete(tree)
            db.flush()
        else:
            attachment_paths = []

    else:
        attachment_paths = []

    before = {
        "batch_id": batch.id,
        "filename": batch.filename,
        "status": batch.status,
        "tree_ids": tree_ids,
    }
    deleted_count = len(actual_tree_ids) if batch.status == "committed" else 0
    db.delete(batch)
    audit(
        db, user, batch.site_id, "import.deleted",
        before=before,
        after={"trees_deleted": deleted_count},
        reason="Penghapusan batch impor melalui pengelolaan riwayat impor",
    )
    db.commit()

    # Filesystem cleanup is deliberately post-commit; never delete a file when
    # the database transaction rolls back.
    for relative_path in attachment_paths:
        try:
            target = (ASSET_DIR / relative_path).resolve()
            if target.is_relative_to(ASSET_DIR) and target.is_file():
                target.unlink()
        except OSError:
            pass

    return {
        "ok": True,
        "batch_id": batch_id,
        "trees_deleted": deleted_count,
        "observations_deleted": len(observation_rows) if batch.status == "committed" and actual_tree_ids else 0,
        "attachments_deleted": len(attachment_paths),
    }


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