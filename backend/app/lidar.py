"""Private scan assets, immutable registrations, reviewed tree evidence and 3D API."""
from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path
from typing import Literal
from uuid import uuid4

import numpy as np
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import Boolean, Column, Float, Integer, JSON, String, UniqueConstraint, select, update
from sqlalchemy.orm import Session

from .auth import current_user, ensure_site_access, require_editor, require_reviewer
from .db import ASSET_DIR, Base, get_db
from .models import Site, Survey, Tree
from .core import geometry_map
from .lidar_classification import classification_display, parse_classes
from .lidar_preview_cache import file_signature, preview_selection_cache, sample_matching_blocks
from .lidar_io import COLUMNS, WIDTH, apply_transform, frame_to_lonlat, ingest, lonlat_to_frame, metric_crs, source_points, transformed_bounds

router = APIRouter(prefix="/api", tags=["LiDAR"])


def uid():
    return str(uuid4())


def now():
    return datetime.now(timezone.utc).isoformat()


class Scan(Base):
    __tablename__ = "lidar_scans"
    id = Column(String, primary_key=True, default=uid)
    site_id = Column(String, nullable=False, index=True)
    survey_id = Column(String, nullable=False, index=True)
    name = Column(String, nullable=False)
    filename = Column(String, nullable=False)
    raw_path = Column(String, nullable=False)
    analysis_path = Column(String, nullable=False)
    source_sha256 = Column(String, nullable=False)
    point_count = Column(Integer, nullable=False)
    bounds = Column(JSON, nullable=False)
    attributes = Column(JSON, nullable=False)
    coordinate_state = Column(String, nullable=False)
    crs = Column(String, nullable=True)
    units = Column(String, default="m")
    source_units = Column(String, nullable=False)
    vertical_reference = Column(String, nullable=False)
    acquisition_type = Column(String, nullable=False)
    acquired_at = Column(String, nullable=False)
    device = Column(String, default="Unknown")
    axis_convention = Column(String, nullable=False)
    manifest = Column(JSON, nullable=False)
    status = Column(String, default="ready")
    is_demo = Column(Boolean, default=False)
    registration_version = Column(Integer, default=0, nullable=False)
    created_by = Column(String, nullable=False)
    created_at = Column(String, default=now)


class Registration(Base):
    __tablename__ = "lidar_registrations"
    __table_args__ = (UniqueConstraint("scan_id", "version"),)
    id = Column(String, primary_key=True, default=uid)
    scan_id = Column(String, nullable=False, index=True)
    version = Column(Integer, nullable=False)
    target_crs = Column(String, nullable=False)
    matrix = Column(JSON, nullable=False)
    already_applied = Column(Boolean, default=False)
    evidence = Column(JSON, nullable=False)
    fit_rms_m = Column(Float, nullable=False)
    checkpoint_rms_m = Column(Float, nullable=True)
    operator_id = Column(String, nullable=False)
    created_at = Column(String, default=now)


class TreeScanLink(Base):
    __tablename__ = "lidar_tree_links"
    id = Column(String, primary_key=True, default=uid)
    scan_id = Column(String, nullable=False, index=True)
    tree_id = Column(String, nullable=False, index=True)
    kind = Column(String, nullable=False)
    bounds = Column(JSON, nullable=False)
    point_indices = Column(JSON, nullable=True)
    registration_version = Column(Integer, nullable=False)
    segmentation_method = Column(String, nullable=True)
    status = Column(String, default="draft")
    created_by = Column(String, nullable=False)
    reviewed_by = Column(String, nullable=True)
    review_reason = Column(String, nullable=True)
    created_at = Column(String, default=now)


class ScanAnnotation(Base):
    __tablename__ = "lidar_annotations"
    id = Column(String, primary_key=True, default=uid)
    scan_id = Column(String, nullable=False, index=True)
    tree_id = Column(String, nullable=True, index=True)
    registration_version = Column(Integer, nullable=False)
    measure_type = Column(String, nullable=False)
    point_indices = Column(JSON, nullable=False)
    coordinates = Column(JSON, nullable=False)
    value = Column(Float, nullable=True)
    units = Column(String, default="m")
    note = Column(String, nullable=False)
    status = Column(String, default="draft")
    created_by = Column(String, nullable=False)
    reviewed_by = Column(String, nullable=True)
    review_reason = Column(String, nullable=True)
    created_at = Column(String, default=now)


def asset_dir(scan_id: str) -> Path:
    path = ASSET_DIR / "lidar" / scan_id
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_scan(db, user, scan_id):
    scan = db.get(Scan, scan_id)
    if scan is None:
        raise HTTPException(404, "Scan not found.")
    ensure_site_access(db, user, scan.site_id)
    return scan


def registration(db, scan, version=None):
    version = scan.registration_version if version is None else version
    if version == 0:
        return None
    result = db.scalar(select(Registration).where(Registration.scan_id == scan.id, Registration.version == version))
    if result is None:
        raise HTTPException(404, "Registration version not found.")
    return result


def frame(db, scan, version=None):
    reg = registration(db, scan, version)
    return {
        "registration_version": reg.version if reg else 0,
        "crs": reg.target_crs if reg else scan.crs,
        "coordinate_state": "referenced" if reg else scan.coordinate_state,
        "matrix": reg.matrix if reg else None,
        "already_applied": reg.already_applied if reg else False,
        "bounds": transformed_bounds(scan.bounds, reg.matrix, reg.already_applied) if reg else scan.bounds,
    }


def serialize_scan(db, scan):
    result = {key: getattr(scan, key) for key in ("id", "site_id", "survey_id", "name", "filename", "source_sha256", "point_count", "attributes", "units", "source_units", "vertical_reference", "acquisition_type", "acquired_at", "device", "axis_convention", "status", "is_demo", "created_at", "registration_version")}
    current = frame(db, scan)
    result.update({key: current[key] for key in ("crs", "coordinate_state", "bounds")})
    result["manifest"] = scan.manifest
    result["source_coordinate_state"] = scan.coordinate_state
    result["map_ready"] = current["coordinate_state"] == "referenced"
    result["quality_status"] = "reviewed registration" if scan.registration_version else "position declared; registration accuracy not assessed"
    if result["map_ready"]:
        b = current["bounds"]
        result["center_lonlat"] = frame_to_lonlat(current["crs"], (b[0] + b[3]) / 2, (b[1] + b[4]) / 2)
    else:
        result["center_lonlat"] = None
    return result


def check_site_location(db, site_id, crs, bounds):
    site = db.get(Site, site_id)
    lon, lat = frame_to_lonlat(crs, (bounds[0] + bounds[3]) / 2, (bounds[1] + bounds[4]) / 2)
    if not all(math.isfinite(v) for v in (lon, lat)) or abs(lat) > 90 or abs(lon) > 180:
        raise ValueError("Coordinates cannot be placed in the declared CRS.")
    distance = math.hypot((lon - site.longitude) * 111320 * math.cos(math.radians(site.latitude)), (lat - site.latitude) * 110574)
    if distance > 50_000:
        raise ValueError("Scan center is more than 50 km from this site. Check CRS, units, site and CloudCompare global shift.")


@router.get("/scans")
def list_scans(site_id: str, db: Session = Depends(get_db), user=Depends(current_user)):
    ensure_site_access(db, user, site_id)
    return [serialize_scan(db, item) for item in db.scalars(select(Scan).where(Scan.site_id == site_id).order_by(Scan.acquired_at))]


@router.get("/scans/{scan_id}")
def scan_detail(scan_id: str, db: Session = Depends(get_db), user=Depends(current_user)):
    return serialize_scan(db, get_scan(db, user, scan_id))


@router.post("/scans", status_code=201)
def upload_scan(file: UploadFile = File(...), site_id: str = Form(...), survey_id: str = Form(...), name: str = Form(...), acquisition_type: Literal["aerial", "ground", "mobile", "unknown"] = Form("unknown"), coordinate_state: Literal["local", "referenced"] = Form(...), crs: str = Form(""), units: str = Form(...), vertical_reference: str = Form("unknown"), acquired_at: str = Form(""), device: str = Form("unknown"), axis_convention: str = Form("x=east,y=north,z=up"), axis_map: str = Form("{}"), db: Session = Depends(get_db), user=Depends(require_editor)):
    ensure_site_access(db, user, site_id)
    survey = db.get(Survey, survey_id)
    if survey is None or survey.site_id != site_id:
        raise HTTPException(422, "The survey must belong to the selected site.")
    if not name.strip() or len(name) > 200:
        raise HTTPException(422, "Provide a scan name of 1–200 characters.")
    if axis_convention != "x=east,y=north,z=up":
        raise HTTPException(422, "Reorder axes into x=east,y=north,z=up using axis_map before import.")
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in {".csv", ".las", ".laz"}:
        raise HTTPException(422, "Upload a CSV, LAS, or LAZ scan.")
    scan_id = uid()
    directory = asset_dir(scan_id)
    raw, analysis = directory / f"source{suffix}", directory / "analysis.f64"
    limit = int(os.environ.get("MAX_SCAN_BYTES", str(1024 * 1024 * 1024)))
    checksum = hashlib.sha256()
    size = 0
    try:
        mapping = json.loads(axis_map)
        if not isinstance(mapping, dict) or any(not isinstance(v, str) for v in mapping.values()):
            raise ValueError("axis_map must be a JSON object mapping attribute names to CSV columns.")
        with raw.open("xb") as output:
            while chunk := file.file.read(1024 * 1024):
                size += len(chunk)
                if size > limit:
                    raise ValueError(f"Scan exceeds the configured {limit // 1024 // 1024} MB upload limit.")
                checksum.update(chunk)
                output.write(chunk)
        metadata = ingest(raw, analysis, coordinate_state=coordinate_state, crs=crs or None, units=units, axis_map=mapping)
        if coordinate_state == "referenced":
            check_site_location(db, site_id, crs, metadata["bounds"])
        if acquired_at:
            datetime.fromisoformat(acquired_at.replace("Z", "+00:00"))
        scan = Scan(id=scan_id, site_id=site_id, survey_id=survey_id, name=name.strip(), filename=Path(file.filename).name, raw_path=str(raw), analysis_path=str(analysis), source_sha256=checksum.hexdigest(), point_count=metadata["point_count"], bounds=metadata["bounds"], attributes=metadata["attributes"], coordinate_state=coordinate_state, crs=crs or None, source_units=units, units="m", vertical_reference=vertical_reference, acquisition_type=acquisition_type, acquired_at=acquired_at or survey.acquired_at, device=device, axis_convention=axis_convention, manifest={**metadata, "source_bytes": size, "axis_map": mapping, "preview_method": "deterministic bounded stratified sample", "analysis_complete": True}, created_by=user.id)
        db.add(scan)
        db.commit()
        return serialize_scan(db, scan)
    except (ValueError, UnicodeError, OSError, RuntimeError) as exc:
        db.rollback()
        for path in (raw, analysis):
            if path.exists():
                path.unlink()
        raise HTTPException(422, str(exc)) from exc


@router.get("/scans/{scan_id}/file")
def download_scan(scan_id: str, db: Session = Depends(get_db), user=Depends(current_user)):
    scan = get_scan(db, user, scan_id)
    return FileResponse(scan.raw_path, filename=scan.filename, media_type="application/octet-stream", headers={"Cache-Control": "private, no-store", "X-Content-SHA256": scan.source_sha256})


@router.get("/scans/{scan_id}/analysis")
def download_analysis(scan_id: str, registration_version: int | None = None, db: Session = Depends(get_db), user=Depends(current_user)):
    scan = get_scan(db, user, scan_id)
    current = frame(db, scan, registration_version)
    def rows():
        data = source_points(Path(scan.analysis_path), scan.point_count)
        yield ",".join([*COLUMNS, "source_point_index", "registration_version"]) + "\n"
        for start in range(0, scan.point_count, 10_000):
            chunk = np.array(data[start:start + 10_000])
            chunk[:, :3] = apply_transform(chunk[:, :3], current["matrix"], current["already_applied"])
            yield "".join(",".join([*(format(v, ".15g") if math.isfinite(v) else "" for v in row), str(start + i), str(current["registration_version"])]) + "\n" for i, row in enumerate(chunk))
    return StreamingResponse(rows(), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="scan-{scan.id}-registration-{current["registration_version"]}.csv"', "Cache-Control": "private, no-store"})


def parse_bounds(value):
    if value is None:
        return None
    try:
        bounds = np.asarray([float(v) for v in value.split(",")]) if isinstance(value, str) else np.asarray(value, dtype=float)
        if bounds.shape != (6,) or not np.isfinite(bounds).all() or np.any(bounds[:3] > bounds[3:]):
            raise ValueError()
        return bounds
    except (ValueError, TypeError):
        raise HTTPException(422, "Bounds require minX,minY,minZ,maxX,maxY,maxZ in current metric frame.")


@router.get("/scans/{scan_id}/points")
def preview_points(scan_id: str, limit: int = Query(20_000, ge=1, le=100_000), offset: int = Query(0, ge=0), budget: int = Query(100_000, ge=100, le=500_000), bounds: str | None = None, registration_version: int | None = None, color_by: Literal["rgb", "elevation", "classification", "height_above_ground", "intensity", "segment"] = "rgb", classes: str | None = None, db: Session = Depends(get_db), user=Depends(current_user)):
    scan = get_scan(db, user, scan_id)
    current = frame(db, scan, registration_version)
    selected_classes = parse_classes(classes)
    if (selected_classes is not None or color_by == "classification") and "classification" not in scan.attributes:
        raise HTTPException(422, "This scan has no classification attribute.")
    data = source_points(Path(scan.analysis_path), scan.point_count)
    crop = parse_bounds(bounds)
    class_column = COLUMNS.index("classification")
    # Filter the COMPLETE source before sampling, so rare selected classes do not
    # disappear in a pre-decimated overview. Work buffers stay chunk-bounded.
    if crop is not None or selected_classes is not None:
        index = scan.manifest.get("spatial_index")
        directory = Path(scan.analysis_path).parent / index["directory"] if index else None
        def spatial_blocks():
            if crop is not None and directory and (directory / "index.json").is_file():
                from .lidar_index import indexed_blocks
                yield from indexed_blocks(directory, data, crop, current["matrix"], current["already_applied"])
            else:
                for start in range(0, scan.point_count, 50_000):
                    if crop is None:
                        yield np.arange(start, min(start + 50_000, scan.point_count), dtype=np.int64)
                    else:
                        xyz = apply_transform(data[start:start + 50_000, :3], current["matrix"], current["already_applied"])
                        yield start + np.flatnonzero(np.all((xyz >= crop[:3]) & (xyz <= crop[3:]), axis=1))
        def matching_blocks():
            if selected_classes == ():
                return
            for block in spatial_blocks():
                if selected_classes is not None:
                    block = block[np.isin(data[block, class_column], selected_classes)]
                yield block
        # Authorization and frame resolution above run on EVERY request. Cache
        # only bounded selected IDs, never an authorization result or full cloud.
        key = (
            scan.id, file_signature(Path(scan.analysis_path)), scan.source_sha256,
            scan.manifest.get("analysis_sha256"), scan.point_count,
            current["registration_version"], tuple(current["matrix"] or ()),
            current["already_applied"], tuple(crop) if crop is not None else None,
            selected_classes, budget,
            file_signature(directory / "index.json") if directory else None,
        )
        selection = preview_selection_cache.get_or_compute(key, lambda: sample_matching_blocks(matching_blocks, budget))
        matched_count = selection.matched_count
        indices = selection.indices[offset:offset + limit]
    else:
        matched_count = scan.point_count
        indices = np.linspace(0, scan.point_count - 1, min(scan.point_count, budget), dtype=np.int64)[offset:offset + limit]
    values = np.asarray(data[indices])
    xyz = apply_transform(values[:, :3], current["matrix"], current["already_applied"])
    b = np.asarray(current["bounds"])
    origin = (b[:3] + b[3:]) / 2
    classifications, class_colors, classification_legend = classification_display(values[:, class_column])
    color = np.zeros((len(indices), 3))
    actual_color = color_by
    if color_by == "rgb" and all(key in scan.attributes for key in ("red", "green", "blue")):
        color = np.nan_to_num(values[:, 3:6], nan=0.5 * scan.manifest["color_scale"]) / scan.manifest["color_scale"]
    elif color_by == "classification":
        color = class_colors
    elif color_by == "segment":
        color[:] = [.25, .32, .32]
        for j, link in enumerate(db.scalars(select(TreeScanLink).where(TreeScanLink.scan_id == scan.id, TreeScanLink.kind == "segment", TreeScanLink.status == "approved", TreeScanLink.registration_version == current["registration_version"]))):
            mask = np.isin(indices, link.point_indices or [])
            color[mask] = [((j * 47 + 80) % 200 + 55) / 255, ((j * 73 + 100) % 200 + 55) / 255, ((j * 109 + 40) % 200 + 55) / 255]
    else:
        if color_by in {"height_above_ground", "classification", "intensity"} and color_by not in scan.attributes:
            raise HTTPException(422, f"This scan has no {color_by} attribute. Elevation is not height above ground.")
        actual_color = "elevation" if color_by == "rgb" else color_by
        val = values[:, COLUMNS.index(actual_color)] if actual_color in COLUMNS else xyz[:, 2]
        finite = np.isfinite(val)
        if finite.any():
            low, high = (b[2], b[5]) if actual_color == "elevation" else (np.nanmin(val), np.nanmax(val))
            normalized = np.nan_to_num((val - low) / max(high - low, 1e-9), nan=0)
            color = np.column_stack((.18 + .72 * normalized, .75 - .2 * normalized, .70 - .5 * normalized))
            color[~finite] = [.4, .4, .4]
    sample_count = min(matched_count, budget)
    return {"positions": (xyz - origin).reshape(-1).tolist(), "colors": np.clip(color, 0, 1).reshape(-1).tolist(), "point_indices": indices.tolist(), "classifications": classifications, "classification_legend": classification_legend, "total": scan.point_count, "matched_total": matched_count, "sample_total": sample_count, "next_offset": offset + len(indices) if offset + len(indices) < sample_count else None, "origin": origin.tolist(), "bounds": current["bounds"], "crs": current["crs"], "coordinate_state": current["coordinate_state"], "registration_version": current["registration_version"], "color_by": actual_color, "units": "m", "is_decimated": sample_count < matched_count, "analysis_complete": True}


class ControlPair(BaseModel):
    source: list[float] = Field(min_length=3, max_length=3)
    target: list[float] = Field(min_length=3, max_length=3)
    label: str = ""


class RegistrationInput(BaseModel):
    expected_version: int = Field(ge=0)
    target_crs: str
    matrix: list[float] = Field(min_length=16, max_length=16)
    already_applied: bool = False
    source_frame: str = Field(min_length=1)
    target_frame: str = Field(min_length=1)
    controls: list[ControlPair] = Field(min_length=3, max_length=1000)
    checkpoints: list[ControlPair] = Field(default_factory=list, max_length=1000)
    tolerance_m: float = Field(gt=0)
    global_shift: list[float] = Field(default_factory=lambda: [0, 0, 0], min_length=3, max_length=3)
    global_scale: float = Field(default=1, gt=0)
    scale_reason: str = ""
    software: str = Field(min_length=1)
    operator: str = Field(min_length=1)
    reason: str = Field(min_length=3)
    vertical_reference: str = Field(min_length=1)


def registration_quality(payload):
    matrix = np.asarray(payload.matrix).reshape(4, 4)
    if not np.isfinite(matrix).all() or not np.allclose(matrix[3], [0, 0, 0, 1], atol=1e-10):
        raise ValueError("Matrix must be a finite row-major 4×4 affine transform: target = M × source.")
    metric_crs(payload.target_crs)
    if not math.isfinite(payload.tolerance_m) or not all(math.isfinite(v) for v in payload.global_shift) or not math.isfinite(payload.global_scale):
        raise ValueError("Registration quality values must be finite.")
    singular = np.linalg.svd(matrix[:3, :3], compute_uv=False)
    if not np.allclose(singular, singular[0], rtol=1e-5) or singular[-1] < 1e-9 or np.linalg.det(matrix[:3, :3]) <= 0:
        raise ValueError("Registration must be a rigid transform or documented uniform scale; shears/reflections are unsupported.")
    if (not np.allclose(singular, 1., rtol=1e-5) or payload.global_scale != 1) and not payload.scale_reason.strip():
        raise ValueError("A unit/calibration reason is required when scale is changed.")
    source = np.asarray([p.source for p in payload.controls])
    target = np.asarray([p.target for p in payload.controls])
    if not np.isfinite(source).all() or not np.isfinite(target).all():
        raise ValueError("Control coordinates must be finite.")
    if np.linalg.matrix_rank(source - source.mean(axis=0), tol=1e-8) < 2 or np.linalg.matrix_rank(target - target.mean(axis=0), tol=1e-8) < 2:
        raise ValueError("At least three non-collinear control points are required.")
    residuals = np.linalg.norm(apply_transform(source, payload.matrix) - target, axis=1)
    rms = float(np.sqrt(np.mean(residuals ** 2)))
    if np.max(residuals) > payload.tolerance_m:
        raise ValueError("One or more control residuals exceed the declared tolerance.")
    check_residuals = []
    if payload.checkpoints:
        cp_source = np.asarray([p.source for p in payload.checkpoints])
        cp_target = np.asarray([p.target for p in payload.checkpoints])
        if not np.isfinite(cp_source).all() or not np.isfinite(cp_target).all():
            raise ValueError("Checkpoint coordinates must be finite.")
        check_residuals = np.linalg.norm(apply_transform(cp_source, payload.matrix) - cp_target, axis=1).tolist()
        if max(check_residuals) > payload.tolerance_m:
            raise ValueError("One or more independent checkpoints exceed the declared tolerance.")
    return rms, (float(np.sqrt(np.mean(np.square(check_residuals)))) if check_residuals else None), residuals.tolist(), check_residuals


@router.get("/scans/{scan_id}/registrations")
def list_registrations(scan_id: str, db: Session = Depends(get_db), user=Depends(current_user)):
    get_scan(db, user, scan_id)
    return [{key: getattr(r, key) for key in ("id", "version", "target_crs", "matrix", "already_applied", "evidence", "fit_rms_m", "checkpoint_rms_m", "operator_id", "created_at")} for r in db.scalars(select(Registration).where(Registration.scan_id == scan_id).order_by(Registration.version))]


@router.post("/scans/{scan_id}/registrations", status_code=201)
def add_registration(scan_id: str, payload: RegistrationInput, db: Session = Depends(get_db), user=Depends(require_reviewer)):
    scan = get_scan(db, user, scan_id)
    if payload.expected_version != scan.registration_version:
        raise HTTPException(409, "Registration changed. Reload the scan before creating a new version.")
    try:
        rms, cp_rms, residuals, cp_residuals = registration_quality(payload)
        bounds = transformed_bounds(scan.bounds, payload.matrix, payload.already_applied)
        check_site_location(db, scan.site_id, payload.target_crs, bounds)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    version = scan.registration_version + 1
    result = db.execute(update(Scan).where(Scan.id == scan.id, Scan.registration_version == payload.expected_version).values(registration_version=version))
    if result.rowcount != 1:
        db.rollback()
        raise HTTPException(409, "Registration changed. Reload and retry.")
    record = Registration(scan_id=scan.id, version=version, target_crs=payload.target_crs, matrix=payload.matrix, already_applied=payload.already_applied, evidence={**payload.model_dump(), "control_residuals_m": residuals, "checkpoint_residuals_m": cp_residuals, "transform_convention": "row-major target = M × original_source_metric; never composed with previous versions", "global_shift_application": "metadata only; restored in source export or included once in matrix", "independent_accuracy_assessed": bool(payload.checkpoints)}, fit_rms_m=rms, checkpoint_rms_m=cp_rms, operator_id=user.id)
    db.add(record)
    db.commit()
    db.refresh(scan)
    return serialize_scan(db, scan)


@router.get("/scans/{scan_id}/tree-position")
def tree_position(scan_id: str, tree_id: str, db: Session = Depends(get_db), user=Depends(current_user)):
    scan = get_scan(db, user, scan_id)
    tree = db.get(Tree, tree_id)
    if tree is None or tree.site_id != scan.site_id:
        raise HTTPException(404, "Tree not found in this scan's site.")
    current = frame(db, scan)
    if current["coordinate_state"] != "referenced":
        return {"available": False, "reason": "Scan is unpositioned; automatic map placement is disabled."}
    geometry = geometry_map(db, [tree.id], scan.survey_id).get(tree.id)
    location = geometry or tree
    x, y = lonlat_to_frame(current["crs"], location.longitude, location.latitude)
    return {"available": True, "x": x, "y": y, "z": current["bounds"][2], "units": "m", "registration_version": current["registration_version"]}


@router.get("/scans/{scan_id}/candidates")
def tree_candidates(scan_id: str, x: float, y: float, radius_m: float = Query(10, gt=0, le=100), db: Session = Depends(get_db), user=Depends(current_user)):
    scan = get_scan(db, user, scan_id)
    current = frame(db, scan)
    if not math.isfinite(x) or not math.isfinite(y):
        raise HTTPException(422, "Point coordinates must be finite.")
    if current["coordinate_state"] != "referenced":
        return {"available": False, "reason": "Scan is unpositioned; nearby tree matching is disabled.", "candidates": []}
    candidates = []
    trees = list(db.scalars(select(Tree).where(Tree.site_id == scan.site_id, Tree.archived == False)))
    geometries = geometry_map(db, [tree.id for tree in trees], scan.survey_id)
    for tree in trees:
        location = geometries.get(tree.id) or tree
        tx, ty = lonlat_to_frame(current["crs"], location.longitude, location.latitude)
        distance = math.hypot(tx - x, ty - y)
        if distance <= radius_m:
            candidates.append({"id": tree.id, "tag": tree.tag, "distance_m": round(distance, 2), "match_kind": "proximity candidate; not a segmentation"})
    return {"available": True, "candidates": sorted(candidates, key=lambda row: row["distance_m"])[:20]}


class LinkInput(BaseModel):
    tree_id: str
    bounds: list[float] = Field(min_length=6, max_length=6)
    kind: Literal["region", "segment"] = "region"
    registration_version: int = Field(ge=0)
    point_indices: list[int] | None = Field(default=None, max_length=50_000)
    segmentation_method: str | None = None


def evidence_view(item, scan):
    fields = [column.name for column in item.__table__.columns]
    result = {key: getattr(item, key) for key in fields}
    result["needs_review"] = item.registration_version != scan.registration_version
    return result


def check_tree(db, scan, tree_id):
    tree = db.get(Tree, tree_id)
    if tree is None or tree.site_id != scan.site_id:
        raise HTTPException(422, "Tree must belong to this scan's site.")


@router.get("/scans/{scan_id}/links")
def list_links(scan_id: str, db: Session = Depends(get_db), user=Depends(current_user)):
    scan = get_scan(db, user, scan_id)
    return [evidence_view(link, scan) for link in db.scalars(select(TreeScanLink).where(TreeScanLink.scan_id == scan_id))]


@router.post("/scans/{scan_id}/links", status_code=201)
def add_link(scan_id: str, payload: LinkInput, db: Session = Depends(get_db), user=Depends(require_editor)):
    scan = get_scan(db, user, scan_id)
    check_tree(db, scan, payload.tree_id)
    if payload.registration_version != scan.registration_version:
        raise HTTPException(409, "Registration changed; reload before linking evidence.")
    bounds = parse_bounds(payload.bounds)
    scan_bounds = np.asarray(frame(db, scan)["bounds"])
    if np.any(bounds[:3] < scan_bounds[:3] - .01) or np.any(bounds[3:] > scan_bounds[3:] + .01):
        raise HTTPException(422, "Tree region must be inside the current scan bounds.")
    if payload.kind == "segment":
        if not payload.point_indices or not payload.segmentation_method:
            raise HTTPException(422, "A segment requires explicit source point indices and a segmentation method. Use region for a simple crop.")
        if min(payload.point_indices) < 0 or max(payload.point_indices) >= scan.point_count:
            raise HTTPException(422, "Segment contains invalid source point indices.")
    elif payload.point_indices:
        raise HTTPException(422, "A region uses bounds; use kind segment for explicit point membership.")
    link = TreeScanLink(scan_id=scan_id, **payload.model_dump(), created_by=user.id)
    db.add(link)
    db.commit()
    return evidence_view(link, scan)


class AnnotationInput(BaseModel):
    tree_id: str | None = None
    registration_version: int = Field(ge=0)
    measure_type: Literal["distance", "vertical_difference", "cross_section", "note"]
    point_indices: list[int] = Field(min_length=1, max_length=50)
    note: str = Field(min_length=1, max_length=4000)


@router.get("/scans/{scan_id}/annotations")
def list_annotations(scan_id: str, db: Session = Depends(get_db), user=Depends(current_user)):
    scan = get_scan(db, user, scan_id)
    return [evidence_view(row, scan) for row in db.scalars(select(ScanAnnotation).where(ScanAnnotation.scan_id == scan_id).order_by(ScanAnnotation.created_at.desc()))]


@router.post("/scans/{scan_id}/annotations", status_code=201)
def add_annotation(scan_id: str, payload: AnnotationInput, db: Session = Depends(get_db), user=Depends(require_editor)):
    scan = get_scan(db, user, scan_id)
    if payload.tree_id:
        check_tree(db, scan, payload.tree_id)
    if payload.registration_version != scan.registration_version:
        raise HTTPException(409, "Registration changed; reselect source points before saving.")
    if min(payload.point_indices) < 0 or max(payload.point_indices) >= scan.point_count:
        raise HTTPException(422, "Annotation contains invalid source point indices.")
    if payload.measure_type in {"distance", "vertical_difference", "cross_section"} and len(payload.point_indices) != 2:
        raise HTTPException(422, "This measurement requires exactly two source points.")
    data = source_points(Path(scan.analysis_path), scan.point_count)
    current = frame(db, scan)
    coords = apply_transform(data[payload.point_indices, :3], current["matrix"], current["already_applied"])
    value = None
    if payload.measure_type == "distance":
        value = float(np.linalg.norm(coords[1] - coords[0]))
    elif payload.measure_type == "vertical_difference":
        value = float(coords[1, 2] - coords[0, 2])
    elif payload.measure_type == "cross_section":
        if abs(coords[1, 2] - coords[0, 2]) > .1:
            raise HTTPException(422, "Cross-section endpoints must be within 0.10 m vertically. This is a manual chord, not fitted DBH.")
        value = float(np.linalg.norm(coords[1, :2] - coords[0, :2]))
    item = ScanAnnotation(scan_id=scan.id, **payload.model_dump(), coordinates=coords.tolist(), value=value, units="m", created_by=user.id)
    db.add(item)
    db.commit()
    return evidence_view(item, scan)


class ReviewInput(BaseModel):
    status: Literal["approved", "changes_requested"]
    reason: str = Field(min_length=3, max_length=2000)


@router.post("/scans/{scan_id}/{collection}/{item_id}/review")
def review_evidence(scan_id: str, collection: Literal["links", "annotations"], item_id: str, payload: ReviewInput, db: Session = Depends(get_db), user=Depends(require_reviewer)):
    scan = get_scan(db, user, scan_id)
    model = TreeScanLink if collection == "links" else ScanAnnotation
    item = db.get(model, item_id)
    if item is None or item.scan_id != scan.id:
        raise HTTPException(404, "Evidence record not found.")
    if item.registration_version != scan.registration_version:
        raise HTTPException(409, "Evidence uses an earlier registration. Create a new link/annotation under the current registration.")
    item.status, item.reviewed_by, item.review_reason = payload.status, user.id, payload.reason
    db.commit()
    return evidence_view(item, scan)


def seed_demo_scans(db):
    """Deterministic synthetic crowns/stems; no fabricated field measurements."""
    site = db.get(Site, "demo-site")
    if not site:
        return
    trees = list(db.scalars(select(Tree).where(Tree.site_id == site.id).order_by(Tree.id)))
    for survey_id, factor, name in [("survey-june-2026", 1., "June · synthetic mobile LiDAR"), ("survey-october-2026", 1.03, "October · synthetic mobile LiDAR")]:
        scan_id = "scan-demo-june" if "june" in survey_id else "scan-demo-october"
        if db.get(Scan, scan_id) or not db.get(Survey, survey_id):
            continue
        directory = asset_dir(scan_id)
        raw, analysis = directory / "source.csv", directory / "analysis.f64"
        # Only these exact unregistered demo output files may be replaced after a failed seed.
        for path in (raw, analysis):
            if path.exists():
                path.unlink()
        rng = np.random.default_rng(2026)
        rows, regions = [], []
        for i, tree in enumerate(trees):
            x, y = lonlat_to_frame("EPSG:32749", tree.longitude, tree.latitude)
            height, radius = (8 + (i % 9) * .65) * factor, 2.4 + (i % 5) * .3
            angle = rng.uniform(0, 2 * np.pi, 700)
            u = rng.uniform(-1, 1, 700)
            r = radius * np.sqrt(1 - u * u)
            canopy = np.column_stack((x + r * np.cos(angle), y + r * np.sin(angle), 110 + height - radius + radius * u))
            stem_angle = rng.uniform(0, 2 * np.pi, 180)
            stem = np.column_stack((x + .17 * np.cos(stem_angle), y + .17 * np.sin(stem_angle), rng.uniform(110, 110 + height - 1, 180)))
            xyz = np.vstack((canopy, stem))
            colors = np.vstack((np.column_stack((rng.integers(38, 95, 700), rng.integers(115, 205, 700), rng.integers(55, 115, 700))), np.tile([138, 103, 70], (180, 1))))
            begin = len(rows)
            rows.extend(np.column_stack((xyz, colors, np.full(len(xyz), 5))).tolist())
            regions.append((tree.id, begin, len(rows), [*xyz.min(axis=0), *xyz.max(axis=0)]))
        if not rows:
            continue
        with raw.open("x", encoding="utf-8", newline="") as dest:
            dest.write("x,y,z,red,green,blue,classification\n")
            for row in rows:
                dest.write(",".join(format(v, ".9f") for v in row) + "\n")
        metadata = ingest(raw, analysis, coordinate_state="referenced", crs="EPSG:32749", units="m")
        scan = Scan(id=scan_id, site_id=site.id, survey_id=survey_id, name=name, filename="synthetic-canopies.csv", raw_path=str(raw), analysis_path=str(analysis), source_sha256=hashlib.sha256(raw.read_bytes()).hexdigest(), point_count=metadata["point_count"], bounds=metadata["bounds"], attributes=metadata["attributes"], coordinate_state="referenced", crs="EPSG:32749", units="m", source_units="m", vertical_reference="synthetic local elevation; not surveyed", acquisition_type="mobile", acquired_at=db.get(Survey, survey_id).acquired_at, device="synthetic software fixture", axis_convention="x=east,y=north,z=up", manifest={**metadata, "analysis_complete": True, "preview_method": "deterministic bounded stratified sample", "warning": "Synthetic crowns and stems; no scientific validation"}, is_demo=True, created_by="demo-seed")
        db.add(scan)
        for tree_id, start, end, bounds in regions:
            db.add(TreeScanLink(scan_id=scan_id, tree_id=tree_id, kind="segment", bounds=[float(v) for v in bounds], point_indices=list(range(start, end)), segmentation_method="synthetic known membership", registration_version=0, status="approved", created_by="demo-seed", reviewed_by="demo-seed", review_reason="Synthetic membership for software verification"))
        db.commit()
