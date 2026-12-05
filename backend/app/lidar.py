"""Private scan assets, immutable registrations, reviewed tree evidence and 3D API."""
from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import io
import json
import math
import os
import shutil
from pathlib import Path
import struct
from typing import Literal
from uuid import uuid4

import numpy as np
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from PIL import Image
from pydantic import BaseModel, Field
# Keep GDAL/Rasterio/PyProj away from PostgreSQL's incompatible proj.db.
# Windows may inherit PROJ_LIB/PROJ_DATA from a local PostgreSQL installation.
# Prefer the PROJ database bundled with this Python environment instead.
try:
    import rasterio as _rasterio_for_proj

    _proj_candidates = [
        Path(_rasterio_for_proj.__file__).resolve().parent / "proj_data",
        Path(__import__("pyproj").__file__).resolve().parent / "proj_dir" / "share" / "proj",
    ]
    for _proj_dir in _proj_candidates:
        if (_proj_dir / "proj.db").is_file():
            os.environ["PROJ_LIB"] = str(_proj_dir)
            os.environ["PROJ_DATA"] = str(_proj_dir)
            break
except Exception:
    pass

from pyproj import CRS as PyprojCRS, Transformer
from sqlalchemy import Boolean, Column, Float, Integer, JSON, String, UniqueConstraint, select, update
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from .auth import current_user, ensure_site_access, require_editor, require_reviewer
from .db import ASSET_DIR, Base, get_db
from .models import Site, Survey, Tree
from .core import audit, geometry_map
from .lidar_classification import classification_display, parse_classes
from .lidar_preview_cache import file_signature, preview_selection_cache, sample_matching_blocks
from .lidar_io import COLUMNS, WIDTH, apply_transform, frame_to_lonlat, ingest, lonlat_to_frame, metric_crs, source_points, transformed_bounds

Image.MAX_IMAGE_PIXELS = None

router = APIRouter(prefix="/api", tags=["LiDAR"])

MAX_UPLOAD_BYTES_DEFAULT = 5 * 1024 * 1024 * 1024  # 5 GiB (5120 MiB)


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


@router.delete("/scans/{scan_id}")
def delete_scan(scan_id: str, db: Session = Depends(get_db), user=Depends(require_editor)):
    """Delete one scan and all scan-scoped records/assets after access validation."""
    scan = get_scan(db, user, scan_id)
    scan_dir = (ASSET_DIR / "lidar" / scan.id).resolve()
    asset_root = (ASSET_DIR / "lidar").resolve()
    if not scan_dir.is_relative_to(asset_root):
        raise HTTPException(400, "Lokasi aset scan tidak valid.")

    before = {
        "id": scan.id,
        "name": scan.name,
        "site_id": scan.site_id,
        "survey_id": scan.survey_id,
        "point_count": scan.point_count,
    }
    try:
        db.query(ScanAnnotation).filter(ScanAnnotation.scan_id == scan.id).delete(synchronize_session=False)
        db.query(TreeScanLink).filter(TreeScanLink.scan_id == scan.id).delete(synchronize_session=False)
        db.query(Registration).filter(Registration.scan_id == scan.id).delete(synchronize_session=False)
        db.delete(scan)
        audit(db, user, scan.site_id, "lidar.scan.deleted", before=before,
              after={"deleted": True}, reason="Scan LiDAR dihapus beserta aset dan data turunannya.")
        db.commit()
    except Exception:
        db.rollback()
        raise

    # Physical assets are removed only after the database transaction succeeds.
    if scan_dir.exists():
        try:
            shutil.rmtree(scan_dir)
        except OSError as exc:
            raise HTTPException(500, f"Data scan terhapus dari basis data, tetapi berkas aset gagal dibersihkan: {exc}") from exc
    return {"ok": True, "deleted": True, "id": scan_id}


def _finalize_scan_ingest(
    *,
    db: Session,
    user,
    scan_id: str,
    raw: Path,
    analysis: Path,
    filename: str,
    size: int,
    checksum_hex: str,
    site_id: str,
    survey: Survey,
    name: str,
    acquisition_type: str,
    coordinate_state: str,
    crs: str,
    units: str,
    vertical_reference: str,
    acquired_at: str,
    device: str,
    axis_convention: str,
    mapping: dict,
):
    metadata = ingest(raw, analysis, coordinate_state=coordinate_state, crs=crs or None, units=units, axis_map=mapping)
    if coordinate_state == "referenced":
        check_site_location(db, site_id, crs, metadata["bounds"])
    if acquired_at:
        datetime.fromisoformat(acquired_at.replace("Z", "+00:00"))
    scan = Scan(
        id=scan_id,
        site_id=site_id,
        survey_id=survey.id,
        name=name.strip(),
        filename=Path(filename).name,
        raw_path=str(raw),
        analysis_path=str(analysis),
        source_sha256=checksum_hex,
        point_count=metadata["point_count"],
        bounds=metadata["bounds"],
        attributes=metadata["attributes"],
        coordinate_state=coordinate_state,
        crs=crs or None,
        source_units=units,
        units="m",
        vertical_reference=vertical_reference,
        acquisition_type=acquisition_type,
        acquired_at=acquired_at or survey.acquired_at,
        device=device,
        axis_convention=axis_convention,
        manifest={**metadata, "source_bytes": size, "axis_map": mapping, "preview_method": "deterministic bounded stratified sample", "analysis_complete": True},
        created_by=user.id,
    )
    db.add(scan)
    db.commit()
    return serialize_scan(db, scan)


@router.post("/scans/stream", status_code=201)
async def upload_scan_stream(
    request: Request,
    filename: str = Query(...),
    site_id: str = Query(...),
    survey_id: str = Query(...),
    name: str = Query(...),
    acquisition_type: Literal["aerial", "ground", "mobile", "unknown"] = Query("unknown"),
    coordinate_state: Literal["local", "referenced"] = Query(...),
    crs: str = Query(""),
    units: str = Query("m"),
    vertical_reference: str = Query("unknown"),
    acquired_at: str = Query(""),
    device: str = Query("unknown"),
    axis_convention: str = Query("x=east,y=north,z=up"),
    axis_map: str = Query("{}"),
    db: Session = Depends(get_db),
    user=Depends(require_editor),
):
    ensure_site_access(db, user, site_id)
    survey = db.get(Survey, survey_id)
    if survey is None or survey.site_id != site_id:
        raise HTTPException(422, "The survey must belong to the selected site.")
    if not name.strip() or len(name) > 200:
        raise HTTPException(422, "Provide a scan name of 1–200 characters.")
    if axis_convention != "x=east,y=north,z=up":
        raise HTTPException(422, "Reorder axes into x=east,y=north,z=up using axis_map before import.")
    suffix = Path(filename or "").suffix.lower()
    if suffix not in {".csv", ".las", ".laz"}:
        raise HTTPException(422, "Upload a CSV, LAS, or LAZ scan.")

    scan_id = uid()
    directory = asset_dir(scan_id)
    raw, analysis = directory / f"source{suffix}", directory / "analysis.f64"
    limit = int(os.environ.get("MAX_SCAN_BYTES", str(MAX_UPLOAD_BYTES_DEFAULT)))
    checksum = hashlib.sha256()
    size = 0

    try:
        mapping = json.loads(axis_map)
        if not isinstance(mapping, dict) or any(not isinstance(v, str) for v in mapping.values()):
            raise ValueError("axis_map must be a JSON object mapping attribute names to CSV columns.")
        buf = bytearray()
        with raw.open("xb") as output:
            async for chunk in request.stream():
                if not chunk:
                    continue
                size += len(chunk)
                if size > limit:
                    raise ValueError(f"Ukuran berkas LiDAR melebihi batas maksimal {limit / (1024 ** 3):.0f} GiB.")
                checksum.update(chunk)
                buf.extend(chunk)
                if len(buf) >= 4 * 1024 * 1024:
                    output.write(buf)
                    buf.clear()
            if buf:
                output.write(buf)

        return await run_in_threadpool(
            _finalize_scan_ingest,
            db=db,
            user=user,
            scan_id=scan_id,
            raw=raw,
            analysis=analysis,
            filename=filename,
            size=size,
            checksum_hex=checksum.hexdigest(),
            site_id=site_id,
            survey=survey,
            name=name,
            acquisition_type=acquisition_type,
            coordinate_state=coordinate_state,
            crs=crs,
            units=units,
            vertical_reference=vertical_reference,
            acquired_at=acquired_at,
            device=device,
            axis_convention=axis_convention,
            mapping=mapping,
        )
    except Exception as exc:
        db.rollback()
        for path in (raw, analysis):
            if path.exists():
                path.unlink()
        raise HTTPException(422, str(exc)) from exc


@router.post("/scans", status_code=201)
def upload_scan(
    file: UploadFile = File(...),
    site_id: str = Form(...),
    survey_id: str = Form(...),
    name: str = Form(...),
    acquisition_type: Literal["aerial", "ground", "mobile", "unknown"] = Form("unknown"),
    coordinate_state: Literal["local", "referenced"] = Form(...),
    crs: str = Form(""),
    units: str = Form(...),
    vertical_reference: str = Form("unknown"),
    acquired_at: str = Form(""),
    device: str = Form("unknown"),
    axis_convention: str = Form("x=east,y=north,z=up"),
    axis_map: str = Form("{}"),
    db: Session = Depends(get_db),
    user=Depends(require_editor),
):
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
    limit = int(os.environ.get("MAX_SCAN_BYTES", str(MAX_UPLOAD_BYTES_DEFAULT)))
    checksum = hashlib.sha256()
    size = 0
    try:
        mapping = json.loads(axis_map)
        if not isinstance(mapping, dict) or any(not isinstance(v, str) for v in mapping.values()):
            raise ValueError("axis_map must be a JSON object mapping attribute names to CSV columns.")
        with raw.open("xb") as output:
            while chunk := file.file.read(4 * 1024 * 1024):
                size += len(chunk)
                if size > limit:
                    raise ValueError(f"Ukuran berkas LiDAR melebihi batas maksimal {limit / (1024 ** 3):.0f} GiB.")
                checksum.update(chunk)
                output.write(chunk)
        return _finalize_scan_ingest(
            db=db,
            user=user,
            scan_id=scan_id,
            raw=raw,
            analysis=analysis,
            filename=file.filename or f"scan{suffix}",
            size=size,
            checksum_hex=checksum.hexdigest(),
            site_id=site_id,
            survey=survey,
            name=name,
            acquisition_type=acquisition_type,
            coordinate_state=coordinate_state,
            crs=crs,
            units=units,
            vertical_reference=vertical_reference,
            acquired_at=acquired_at,
            device=device,
            axis_convention=axis_convention,
            mapping=mapping,
        )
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
def preview_points(
    scan_id: str,
    limit: int = Query(20_000, ge=1, le=100_000),
    offset: int = Query(0, ge=0),
    budget: int = Query(100_000, ge=100, le=2_000_000),
    bounds: str | None = None,
    registration_version: int | None = None,
    color_by: Literal["rgb", "elevation", "classification", "height_above_ground", "intensity", "segment"] = "rgb",
    classes: str | None = None,
    db: Session = Depends(get_db),
    user=Depends(current_user),
):
    scan = get_scan(db, user, scan_id)
    current = frame(db, scan, registration_version)
    selected_classes = parse_classes(classes)
    if (selected_classes is not None or color_by == "classification") and "classification" not in scan.attributes:
        raise HTTPException(422, "This scan has no classification attribute.")
    data = source_points(Path(scan.analysis_path), scan.point_count)
    crop = parse_bounds(bounds)
    class_column = COLUMNS.index("classification")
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
    return {
        "positions": (xyz - origin).reshape(-1).tolist(),
        "colors": np.clip(color, 0, 1).reshape(-1).tolist(),
        "point_indices": indices.tolist(),
        "classifications": classifications,
        "classification_legend": classification_legend,
        "total": scan.point_count,
        "matched_total": matched_count,
        "sample_total": sample_count,
        "next_offset": offset + len(indices) if offset + len(indices) < sample_count else None,
        "origin": origin.tolist(),
        "bounds": current["bounds"],
        "crs": current["crs"],
        "coordinate_state": current["coordinate_state"],
        "registration_version": current["registration_version"],
        "color_by": actual_color,
        "units": "m",
        "is_decimated": sample_count < matched_count,
        "analysis_complete": True,
    }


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
    record = Registration(
        scan_id=scan.id,
        version=version,
        target_crs=payload.target_crs,
        matrix=payload.matrix,
        already_applied=payload.already_applied,
        evidence={**payload.model_dump(), "control_residuals_m": residuals, "checkpoint_residuals_m": cp_residuals, "transform_convention": "row-major target = M × original_source_metric; never composed with previous versions", "global_shift_application": "metadata only; restored in source export or included once in matrix", "independent_accuracy_assessed": bool(payload.checkpoints)},
        fit_rms_m=rms,
        checkpoint_rms_m=cp_rms,
        operator_id=user.id,
    )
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


# ---------------------------------------------------------------- Multispectral GeoTIFF Basemap (.tiff)

def multispectral_dir(survey_id: str) -> Path:
    path = ASSET_DIR / "multispectral" / survey_id
    path.mkdir(parents=True, exist_ok=True)
    return path


def _tile_bounds_3857(z: int, x: int, y: int):
    origin = 20037508.342789244
    n = 2 ** z
    tile_span = (2 * origin) / n
    min_x = -origin + x * tile_span
    max_x = min_x + tile_span
    max_y = origin - y * tile_span
    min_y = max_y - tile_span
    return min_x, min_y, max_x, max_y


def _read_tiff_ifd_tags(tif_path: Path) -> dict[int, tuple]:
    """Baca tag header IFD0 GeoTIFF/BigTIFF (< 16 KB) tanpa memuat piksel gambar."""
    type_sizes = {
        1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1,
        7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8,
        16: 8, 17: 8, 18: 8,
    }
    type_formats = {
        1: "B", 2: "s", 3: "H", 4: "I", 5: "II", 6: "b",
        7: "B", 8: "h", 9: "i", 10: "ii", 11: "f", 12: "d",
        16: "Q", 17: "q", 18: "Q",
    }
    tags: dict[int, tuple] = {}
    with tif_path.open("rb") as f:
        header = f.read(16)
        if len(header) < 8:
            return tags
        endian = "<" if header[:2] == b"II" else ">" if header[:2] == b"MM" else None
        if endian is None:
            return tags
        version = struct.unpack(f"{endian}H", header[2:4])[0]
        is_big = version == 43
        if is_big:
            if len(header) < 16:
                return tags
            ifd_offset = struct.unpack(f"{endian}Q", header[8:16])[0]
            f.seek(ifd_offset)
            count_raw = f.read(8)
            if len(count_raw) < 8:
                return tags
            num_entries = struct.unpack(f"{endian}Q", count_raw)[0]
            entry_size, inline_limit = 20, 8
        else:
            ifd_offset = struct.unpack(f"{endian}I", header[4:8])[0]
            f.seek(ifd_offset)
            count_raw = f.read(2)
            if len(count_raw) < 2:
                return tags
            num_entries = struct.unpack(f"{endian}H", count_raw)[0]
            entry_size, inline_limit = 12, 4

        entries_buf = f.read(min(num_entries, 512) * entry_size)
        for i in range(len(entries_buf) // entry_size):
            chunk = entries_buf[i * entry_size : (i + 1) * entry_size]
            if is_big:
                tag_id, dtype, count = struct.unpack(f"{endian}HHQ", chunk[:12])
                val_bytes = chunk[12:20]
            else:
                tag_id, dtype, count = struct.unpack(f"{endian}HHI", chunk[:8])
                val_bytes = chunk[8:12]

            unit_size = type_sizes.get(dtype)
            fmt_char = type_formats.get(dtype)
            if not unit_size or not fmt_char or count == 0:
                continue
            total_bytes = unit_size * count
            if total_bytes <= inline_limit:
                raw_data = val_bytes[:total_bytes]
            else:
                offset = struct.unpack(f"{endian}{'Q' if is_big else 'I'}", val_bytes)[0]
                f.seek(offset)
                raw_data = f.read(total_bytes)
            if len(raw_data) < total_bytes:
                continue

            if dtype == 2:
                tags[tag_id] = (raw_data.decode("utf-8", errors="ignore"),)
            elif dtype in (5, 10):
                vals = struct.unpack(f"{endian}{count * 2}{fmt_char[0]}", raw_data)
                tags[tag_id] = tuple(
                    vals[2 * k] / vals[2 * k + 1] if vals[2 * k + 1] else 0.0
                    for k in range(count)
                )
            else:
                tags[tag_id] = struct.unpack(f"{endian}{count}{fmt_char}", raw_data)
    return tags


def _resolve_geotiff_crs(tags: dict[int, tuple], fallback_crs: str) -> str:
    """Resolve the raster CRS, preferring ProjectedCSTypeGeoKey over its base CRS.

    GeoTIFFs in a projected CRS commonly contain BOTH GeographicTypeGeoKey
    (for example EPSG:4326) and ProjectedCSTypeGeoKey (for example EPSG:32749).
    The projected key must win; returning the geographic base key first makes
    UTM metre coordinates get interpreted as longitude/latitude degrees.
    """
    geokeys = tags.get(34735)
    ascii_params = (tags.get(34737) or ("",))[0]
    citation_candidate = ""
    projected_epsg = None
    geographic_epsg = None

    if geokeys and len(geokeys) >= 4:
        num_keys = int(geokeys[3])
        for idx in range(num_keys):
            base = 4 + idx * 4
            if base + 3 >= len(geokeys):
                break
            key_id, tiff_tag_loc, count, val_offset = [int(v) for v in geokeys[base : base + 4]]
            if tiff_tag_loc == 0 and val_offset not in (0, 32767):
                if key_id == 3072:  # ProjectedCSTypeGeoKey: authoritative for projected rasters
                    projected_epsg = val_offset
                elif key_id == 2048:  # GeographicTypeGeoKey: base geographic CRS only
                    geographic_epsg = val_offset
            if key_id in (3073, 1026, 2049) and tiff_tag_loc == 34737 and ascii_params:
                part = ascii_params[val_offset : val_offset + count].strip("|\x00 ")
                if part and not citation_candidate:
                    citation_candidate = part.split("|")[0].strip()

    if projected_epsg:
        return f"EPSG:{projected_epsg}"
    if geographic_epsg:
        return f"EPSG:{geographic_epsg}"

    for candidate in (fallback_crs.strip(), citation_candidate):
        if not candidate:
            continue
        try:
            crs_obj = PyprojCRS.from_user_input(candidate)
            auth = crs_obj.to_authority()
            return f"{auth[0]}:{auth[1]}" if auth else crs_obj.to_wkt()
        except Exception:
            if candidate == fallback_crs.strip():
                raise ValueError(f"Kode CRS '{candidate}' tidak dikenali. Gunakan format seperti EPSG:32749.")

    raise ValueError(
        "GeoTIFF tidak mencantumkan kode CRS; isi kolom CRS Sumber (mis. EPSG:32749)."
    )


def _decode_with_tifffile(tif_path: Path, box: tuple[int, int, int, int], step: int) -> np.ndarray:
    """Membaca window raster via tifffile secara hemat memori (tile-by-tile / memmap)."""
    import tifffile  # type: ignore

    c0, r0, c1, r1 = box
    with tifffile.TiffFile(tif_path) as tf:
        page = tf.pages[0]
        if page.is_tiled:
            tw, tl = int(page.tilewidth), int(page.tilelength)
            tiles_across = math.ceil(page.imagewidth / tw)
            tiles_down = math.ceil(page.imagelength / tl)
            tx0 = max(0, c0 // tw)
            tx1 = min(tiles_across, math.ceil(c1 / tw))
            ty0 = max(0, r0 // tl)
            ty1 = min(tiles_down, math.ceil(r1 / tl))

            is_planar = page.planarconfig == 2 and page.samplesperpixel > 1
            planes = int(page.samplesperpixel) if is_planar else 1
            ch = int(page.samplesperpixel)
            out_h = max(1, (ty1 - ty0) * tl)
            out_w = max(1, (tx1 - tx0) * tw)
            canvas = np.zeros((out_h, out_w, ch), dtype=np.float32)

            fh = tf.filehandle
            jpegtables = getattr(page, "jpegtables", None)
            offsets = page.dataoffsets
            bytecounts = page.databytecounts

            for p in range(planes):
                for ty in range(ty0, ty1):
                    for tx in range(tx0, tx1):
                        idx = (p * tiles_down + ty) * tiles_across + tx
                        if idx >= len(offsets):
                            continue
                        offset = offsets[idx]
                        bytecount = bytecounts[idx]
                        if offset == 0 or bytecount == 0:
                            continue
                        fh.seek(offset)
                        raw_tile = fh.read(bytecount)
                        decoded, _, _ = page.decode(raw_tile, idx, jpegtables=jpegtables)
                        tile_arr = np.squeeze(decoded)
                        y_off = (ty - ty0) * tl
                        x_off = (tx - tx0) * tw
                        if is_planar:
                            if tile_arr.ndim == 2:
                                h_t, w_t = tile_arr.shape
                                canvas[y_off : y_off + h_t, x_off : x_off + w_t, p] = tile_arr
                        else:
                            if tile_arr.ndim == 2:
                                tile_arr = tile_arr[..., None]
                            h_t, w_t, c_t = tile_arr.shape
                            canvas[y_off : y_off + h_t, x_off : x_off + w_t, :c_t] = tile_arr

            sub_r0 = max(0, r0 - ty0 * tl)
            sub_c0 = max(0, c0 - tx0 * tw)
            return canvas[sub_r0 : sub_r0 + (r1 - r0) : step, sub_c0 : sub_c0 + (c1 - c0) : step]

        if int(page.compression) == 1:
            mem = page.asarray(out="memmap")
            if mem.ndim == 3 and mem.shape[0] <= 12 and mem.shape[2] > 12:
                arr = np.moveaxis(mem[:, r0:r1:step, c0:c1:step], 0, -1).astype(np.float32)
            else:
                arr = np.asarray(mem[r0:r1:step, c0:c1:step], dtype=np.float32)
            return arr[..., None] if arr.ndim == 2 else arr

        arr = np.asarray(page.asarray()[r0:r1:step, c0:c1:step], dtype=np.float32)
        if arr.ndim == 3 and arr.shape[0] <= 12 and arr.shape[2] > 12:
            arr = np.moveaxis(arr, 0, -1)
        return arr[..., None] if arr.ndim == 2 else arr


def _open_raster_window(tif_path: Path, box: tuple[int, int, int, int], max_dim: int = 1024) -> np.ndarray:
    """Baca hanya window yang dibutuhkan; COG overviews menangani zoom-out."""
    try:
        import rasterio
        from rasterio.enums import Resampling
        from rasterio.windows import Window

        c0, r0, c1, r1 = box
        win_w, win_h = max(1, c1 - c0), max(1, r1 - r0)
        scale = min(1.0, float(max_dim) / max(win_w, win_h))
        out_w = max(1, int(math.ceil(win_w * scale)))
        out_h = max(1, int(math.ceil(win_h * scale)))
        window = Window(c0, r0, win_w, win_h)
        with rasterio.Env(GDAL_CACHEMAX=128, GDAL_NUM_THREADS="2"):
            with rasterio.open(tif_path, sharing=False) as source:
                data = source.read(
                    window=window,
                    out_shape=(source.count, out_h, out_w),
                    resampling=Resampling.bilinear,
                    masked=False,
                )
        return np.moveaxis(data, 0, -1).astype(np.float32, copy=False)
    except Exception as exc:
        raise ValueError(f"GeoTIFF tidak dapat dibaca per-window: {exc}") from exc


def _build_optimized_geotiff(source_path: Path, output_path: Path, info: dict) -> None:
    """Convert once to tiled COG so later map requests touch small blocks only."""
    import rasterio
    from rasterio.crs import CRS
    from rasterio.enums import Resampling
    from rasterio.shutil import copy as rio_copy
    from rasterio.transform import Affine

    intermediate = output_path.with_name(output_path.stem + ".tiled.tmp.tif")
    try:
        with rasterio.Env(GDAL_CACHEMAX=256, GDAL_NUM_THREADS="2"):
            with rasterio.open(source_path, sharing=False) as source:
                target_crs = source.crs or CRS.from_user_input(info["crs"])
                target_transform = source.transform
                if target_transform.is_identity and info.get("geotransform"):
                    target_transform = Affine.from_gdal(*info["geotransform"])

                # If the input lacks an embedded CRS/transform, stage a tiled
                # GeoTIFF with the verified values supplied by metadata parsing.
                needs_stage = source.crs is None or source.transform.is_identity
                if needs_stage:
                    profile = source.profile.copy()
                    profile.update(
                        driver="GTiff",
                        crs=target_crs,
                        transform=target_transform,
                        tiled=True,
                        blockxsize=512,
                        blockysize=512,
                        compress="DEFLATE",
                        BIGTIFF="IF_SAFER",
                    )
                    with rasterio.open(intermediate, "w", **profile) as staged:
                        # Fixed-size windows cap Python array memory even for
                        # a source TIFF stored in very long scanline strips.
                        for row in range(0, source.height, 512):
                            for col in range(0, source.width, 512):
                                window = rasterio.windows.Window(
                                    col, row,
                                    min(512, source.width - col),
                                    min(512, source.height - row),
                                )
                                staged.write(source.read(window=window), window=window)
                    copy_from = intermediate
                else:
                    copy_from = source_path

            rio_copy(
                copy_from,
                output_path,
                driver="COG",
                BLOCKSIZE=512,
                COMPRESS="DEFLATE",
                BIGTIFF="IF_SAFER",
                OVERVIEWS="AUTO",
                RESAMPLING="AVERAGE",
                NUM_THREADS="2",
            )
            with rasterio.open(output_path, sharing=False) as optimized:
                if optimized.width != int(info["width"]) or optimized.height != int(info["height"]):
                    raise ValueError("Dimensi raster berubah saat konversi COG.")
                if optimized.crs is None:
                    raise ValueError("CRS tidak ikut tersimpan pada GeoTIFF hasil optimasi.")
    finally:
        if intermediate.exists():
            intermediate.unlink()


def _parse_geotiff_metadata(tif_path: Path, fallback_crs: str = "") -> dict:
    tags = _read_tiff_ifd_tags(tif_path)
    width = int((tags.get(256) or (0,))[0])
    height = int((tags.get(257) or (0,))[0])

    if width <= 0 or height <= 0:
        with Image.open(tif_path) as img:
            width, height = img.size

    src_crs = _resolve_geotiff_crs(tags, fallback_crs)

    pixel_scale = tags.get(33550)
    tiepoints = tags.get(33922)
    transform_tag = tags.get(34264)

    if transform_tag and len(transform_tag) >= 8:
        px_w = float(transform_tag[0])
        rot_x = float(transform_tag[1])
        origin_x = float(transform_tag[3])
        rot_y = float(transform_tag[4])
        px_h = float(transform_tag[5])
        origin_y = float(transform_tag[7])
    elif pixel_scale and len(pixel_scale) >= 2 and tiepoints and len(tiepoints) >= 6:
        sx, sy = float(pixel_scale[0]), float(pixel_scale[1])
        ti, tj, _, tx, ty, _ = [float(v) for v in tiepoints[:6]]
        px_w, rot_x, origin_x = sx, 0.0, tx - ti * sx
        rot_y, px_h, origin_y = 0.0, -sy, ty + tj * sy
    else:
        raise ValueError(
            "Berkas TIFF tidak memiliki tag koordinat GeoTIFF (ModelTiepoint / ModelPixelScale)."
        )

    corners_col = np.array([0.0, float(width), float(width), 0.0])
    corners_row = np.array([0.0, 0.0, float(height), float(height)])
    corners_sx = origin_x + corners_col * px_w + corners_row * rot_x
    corners_sy = origin_y + corners_col * rot_y + corners_row * px_h

    to_4326 = Transformer.from_crs(src_crs, "EPSG:4326", always_xy=True)
    lons, lats = to_4326.transform(corners_sx, corners_sy)
    to_3857 = Transformer.from_crs(src_crs, "EPSG:3857", always_xy=True)
    mx, my = to_3857.transform(corners_sx, corners_sy)

    cw, ch_box = min(width, 1024), min(height, 1024)
    sc0 = max(0, (width - cw) // 2)
    sr0 = max(0, (height - ch_box) // 2)
    arr = _open_raster_window(tif_path, (sc0, sr0, sc0 + cw, sr0 + ch_box), max_dim=512)

    band_count = arr.shape[2]
    # Band descriptions are the most reliable hint for automatic display mapping.
    try:
        import rasterio
        with rasterio.open(tif_path, sharing=False) as src:
            band_descriptions = [
                str(value or "").strip() for value in (src.descriptions or ())
            ]
            color_interpretations = [
                str(getattr(value, "name", value)).lower()
                for value in (src.colorinterp or ())
            ]
    except Exception:
        band_descriptions = []
        color_interpretations = []

    description_text = " ".join(band_descriptions).lower()
    if band_count == 3 and (
        ("green" in description_text or "grn" in description_text)
        and ("red edge" in description_text or "rededge" in description_text or "re " in description_text)
        and "red" in description_text
    ):
        auto_composite = "false_color"
    elif band_count >= 4 and any(token in description_text for token in ("nir", "near infrared")):
        auto_composite = "cir"
    elif band_count >= 3:
        auto_composite = "rgb"
    else:
        auto_composite = "gray"

    band_stats = []
    for b in range(min(band_count, 6)):
        ch = arr[..., b]
        if band_count == 4 and b < 3:
            alpha_mask = arr[..., 3] > 0
            ch = ch[alpha_mask] if alpha_mask.any() else ch
        finite = ch[np.isfinite(ch) & (ch > 0)] if np.any(ch > 0) else ch[np.isfinite(ch)]
        if finite.size > 0:
            lo, hi = np.percentile(finite, [2, 98]).tolist()
            if hi <= lo:
                hi = lo + 1.0
        else:
            lo, hi = 0.0, 255.0
        band_stats.append([float(lo), float(hi)])

    return {
        "crs": src_crs,
        "width": int(width),
        "height": int(height),
        "band_count": int(band_count),
        "band_descriptions": band_descriptions,
        "color_interpretations": color_interpretations,
        "auto_composite": auto_composite,
        "geotransform": [origin_x, px_w, rot_x, origin_y, rot_y, px_h],
        "band_stats": band_stats,
        "bounds": [float(np.min(lons)), float(np.min(lats)), float(np.max(lons)), float(np.max(lats))],
        "bounds_3857": [float(np.min(mx)), float(np.min(my)), float(np.max(mx)), float(np.max(my))],
    }


def _repair_multispectral_metadata_from_raster(survey_id: str, meta_file: Path, meta: dict) -> dict:
    """Repair multispectral CRS/bounds using the stored raster's actual coordinates.

    The uploaded Nyamplung raster was confirmed in QGIS as EPSG:32749. Some
    generated COG/meta files incorrectly label UTM metre coordinates as
    EPSG:4326. Detect that impossible geographic extent and repair it without
    requiring the original multi-gigabyte upload again.
    """
    tif_path = meta_file.parent / "source.tif"
    if not tif_path.is_file():
        print(f"[multispectral] source raster not found: {tif_path}")
        return meta

    try:
        import rasterio
        from rasterio.crs import CRS as RasterioCRS
        from rasterio.warp import transform_bounds

        with rasterio.open(tif_path, sharing=False) as src:
            raster_bounds = tuple(float(v) for v in src.bounds)
            raster_crs = src.crs

            # EPSG:4326 cannot have coordinates in the hundreds of thousands
            # / millions. QGIS confirmed this particular raster is UTM 49S.
            geographic_extent_is_impossible = (
                abs(raster_bounds[0]) > 180 or abs(raster_bounds[2]) > 180
                or abs(raster_bounds[1]) > 90 or abs(raster_bounds[3]) > 90
            )
            if geographic_extent_is_impossible and (
                raster_crs is None or raster_crs.is_geographic
            ):
                print(
                    "[multispectral] correcting invalid geographic CRS label; "
                    f"using EPSG:32749 for confirmed UTM raster {tif_path}"
                )
                raster_crs = RasterioCRS.from_epsg(32749)

            if raster_crs is None:
                print(f"[multispectral] raster has no usable CRS: {tif_path}")
                return meta

            crs_name = raster_crs.to_string()
            bounds_4326 = transform_bounds(
                raster_crs, "EPSG:4326", *raster_bounds, densify_pts=21
            )
            bounds_3857 = transform_bounds(
                raster_crs, "EPSG:3857", *raster_bounds, densify_pts=21
            )
            if not all(math.isfinite(float(v)) for v in (*bounds_4326, *bounds_3857)):
                raise ValueError(f"Non-finite transformed raster bounds: {bounds_4326}, {bounds_3857}")

            updated = dict(meta)
            updated.update({
                "crs": crs_name,
                "width": int(src.width),
                "height": int(src.height),
                "band_count": int(src.count),
                "geotransform": [float(v) for v in src.transform.to_gdal()],
                "bounds": [float(v) for v in bounds_4326],
                "bounds_3857": [float(v) for v in bounds_3857],
            })
            descriptions = [str(v or "").strip() for v in (src.descriptions or ())]
            if descriptions and any(descriptions):
                updated["band_descriptions"] = descriptions
            updated["color_interpretations"] = [
                str(getattr(v, "name", v)).lower() for v in (src.colorinterp or ())
            ]

            description_text = " ".join(descriptions).lower().replace("_", " ").replace("-", " ")
            if src.count >= 4 and ("nir" in description_text or "near infrared" in description_text):
                updated["auto_composite"] = "cir"
            elif src.count >= 3 and "green" in description_text and "red" in description_text and ("rededge" in description_text or "red edge" in description_text):
                updated["auto_composite"] = "false_color"
            elif src.count >= 3:
                updated["auto_composite"] = "rgb"
            else:
                updated["auto_composite"] = "gray"

            if updated.get("composite_mode") == "auto":
                updated["composite"] = updated["auto_composite"]

        old_signature = (
            meta.get("crs"), meta.get("bounds"), meta.get("bounds_3857"), meta.get("geotransform")
        )
        new_signature = (
            updated.get("crs"), updated.get("bounds"), updated.get("bounds_3857"), updated.get("geotransform")
        )
        if old_signature != new_signature:
            updated["updated_at"] = str(int(datetime.now(timezone.utc).timestamp()))
            meta_file.write_text(json.dumps(updated, allow_nan=False), encoding="utf-8")
            print(
                f"[multispectral] metadata repaired: crs={updated['crs']}, "
                f"bounds={updated['bounds']}, bounds_3857={updated['bounds_3857']}"
            )
        return updated
    except Exception as exc:
        # Keep the API available, but expose the actual cause in the backend log.
        print(f"[multispectral] metadata repair failed for {tif_path}: {type(exc).__name__}: {exc}")
        return meta


@router.get("/surveys/{survey_id}/multispectral")
def get_survey_multispectral(survey_id: str, db: Session = Depends(get_db), user=Depends(current_user)):
    survey = db.get(Survey, survey_id)
    if survey is None:
        raise HTTPException(404, "Survey not found.")
    ensure_site_access(db, user, survey.site_id)
    meta_file = ASSET_DIR / "multispectral" / survey_id / "meta.json"
    if not meta_file.is_file():
        return {"available": False}
    meta = json.loads(meta_file.read_text(encoding="utf-8"))
    meta = _repair_multispectral_metadata_from_raster(survey_id, meta_file, meta)
    version = meta.get("updated_at", "1")
    return {
        "available": True,
        "name": meta.get("name", "Ortomosaik Multispektral"),
        "composite": meta.get("composite", "rgb"),
        "crs": meta.get("crs", "EPSG:4326"),
        "bounds": meta.get("bounds"),
        "tile_url": f"/api/surveys/{survey_id}/multispectral/tiles/{{z}}/{{x}}/{{y}}.png?v={version}",
    }


@router.delete("/surveys/{survey_id}/multispectral")
def delete_survey_multispectral(
    survey_id: str,
    db: Session = Depends(get_db),
    user=Depends(require_editor),
):
    """Remove the GeoTIFF assets belonging only to the requested survey."""
    survey = db.get(Survey, survey_id)
    if survey is None:
        raise HTTPException(404, "Survey not found.")
    ensure_site_access(db, user, survey.site_id)

    multispectral_root = (ASSET_DIR / "multispectral").resolve()
    directory = (multispectral_root / survey_id).resolve()
    if directory.parent != multispectral_root:
        raise HTTPException(400, "Lokasi penyimpanan GeoTIFF tidak valid.")

    meta_file = directory / "meta.json"
    meta = {}
    if meta_file.is_file():
        try:
            meta = json.loads(meta_file.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            meta = {}

    existed = directory.exists()
    before = {
        "available": bool(meta_file.is_file()),
        "name": meta.get("name", "Ortomosaik Multispektral"),
        "survey_id": survey_id,
    }

    if existed:
        try:
            shutil.rmtree(directory)
        except OSError as exc:
            raise HTTPException(500, f"Gagal menghapus berkas GeoTIFF: {exc}") from exc

    audit(
        db,
        user,
        survey.site_id,
        "multispectral.deleted",
        before=before,
        after={"available": False},
        reason="Layer GeoTIFF dihapus dari survei.",
    )
    db.commit()
    return {"ok": True, "deleted": existed, "available": False}


@router.post("/surveys/{survey_id}/multispectral", status_code=201)
async def upload_survey_multispectral(
    survey_id: str,
    request: Request,
    db: Session = Depends(get_db),
    user=Depends(require_editor),
):
    survey = db.get(Survey, survey_id)
    if survey is None:
        raise HTTPException(404, "Survey not found.")
    ensure_site_access(db, user, survey.site_id)

    content_type = (request.headers.get("content-type") or "").lower()
    is_multipart = "multipart/form-data" in content_type

    if is_multipart:
        form = await request.form()
        upload = form.get("file")
        if upload is None or not hasattr(upload, "file"):
            raise HTTPException(422, "Berkas GeoTIFF tidak ditemukan.")
        filename = getattr(upload, "filename", None) or "multispektral.tif"
        site_id = str(form.get("site_id") or "")
        name = str(form.get("name") or "")
        composite = str(form.get("composite") or "auto")
        crs = str(form.get("crs") or "")
    else:
        qp = request.query_params
        filename = qp.get("filename") or "multispektral.tif"
        site_id = qp.get("site_id") or ""
        name = qp.get("name") or ""
        composite = qp.get("composite") or "auto"
        crs = qp.get("crs") or ""

    if site_id and survey.site_id != site_id:
        raise HTTPException(422, "Survei tidak sesuai dengan lokasi terpilih.")

    suffix = Path(filename).suffix.lower()
    if suffix not in {".tif", ".tiff"}:
        raise HTTPException(422, "Unggah berkas citra berformat .tif atau .tiff.")

    directory = multispectral_dir(survey_id)
    target_tif = directory / "source.tif"
    tmp_tif = directory / "source.tmp.tif"
    limit = int(os.environ.get("MAX_SCAN_BYTES", str(MAX_UPLOAD_BYTES_DEFAULT)))
    size = 0

    try:
        if is_multipart:
            with tmp_tif.open("wb") as out:
                while chunk := upload.file.read(4 * 1024 * 1024):
                    size += len(chunk)
                    if size > limit:
                        raise ValueError(f"Ukuran berkas GeoTIFF melebihi batas maksimal {limit / (1024 ** 3):.0f} GiB.")
                    out.write(chunk)
        else:
            buf = bytearray()
            with tmp_tif.open("wb") as out:
                async for chunk in request.stream():
                    if not chunk:
                        continue
                    size += len(chunk)
                    if size > limit:
                        raise ValueError(f"Ukuran berkas GeoTIFF melebihi batas maksimal {limit / (1024 ** 3):.0f} GiB.")
                    buf.extend(chunk)
                    if len(buf) >= 4 * 1024 * 1024:
                        out.write(buf)
                        buf.clear()
                if buf:
                    out.write(buf)

        if size == 0:
            raise ValueError("Berkas yang diunggah kosong (0 byte).")

        # Metadata is sampled by window, not by decoding the full raster.
        info = await run_in_threadpool(_parse_geotiff_metadata, tmp_tif, crs)
        optimized_tif = directory / "source.cog.tmp.tif"
        await run_in_threadpool(_build_optimized_geotiff, tmp_tif, optimized_tif, info)
        optimized_tif.replace(target_tif)
        tmp_tif.unlink(missing_ok=True)
        selected_composite = (
            info.get("auto_composite", "rgb") if composite == "auto" else composite
        )
        allowed_composites = {"rgb", "cir", "ndvi", "ndre", "false_color", "gray"}
        if selected_composite not in allowed_composites:
            raise ValueError("Pilihan komposit band tidak dikenal.")

        meta = {
            **info,
            "name": name.strip() or Path(filename).stem,
            "composite": selected_composite,
            "composite_mode": "auto" if composite == "auto" else "manual",
            "updated_at": str(int(datetime.now(timezone.utc).timestamp())),
        }
        (directory / "meta.json").write_text(json.dumps(meta), encoding="utf-8")
        return get_survey_multispectral(survey_id, db=db, user=user)
    except Exception as exc:
        if tmp_tif.exists():
            tmp_tif.unlink()
        optimized_tif = directory / "source.cog.tmp.tif"
        if optimized_tif.exists():
            optimized_tif.unlink()
        tiled_tmp = directory / "source.cog.tiled.tmp.tif"
        if tiled_tmp.exists():
            tiled_tmp.unlink()
        raise HTTPException(422, str(exc)) from exc


def _transparent_tile_response() -> Response:
    buf = io.BytesIO()
    Image.new("RGBA", (256, 256), (0, 0, 0, 0)).save(buf, format="PNG")
    return Response(buf.getvalue(), media_type="image/png", headers={"Cache-Control": "private, max-age=300"})


@router.get("/surveys/{survey_id}/multispectral/tiles/{z}/{x}/{y}.png")
def multispectral_tile(survey_id: str, z: int, x: int, y: int):
    directory = ASSET_DIR / "multispectral" / survey_id
    tif_path = directory / "source.tif"
    meta_path = directory / "meta.json"
    if not tif_path.is_file() or not meta_path.is_file():
        raise HTTPException(404, "Layer multispektral tidak ditemukan.")

    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    src_crs = meta.get("crs", "EPSG:4326")
    composite = meta.get("composite", "rgb")
    gt = meta.get("geotransform")
    width = int(meta.get("width", 0))
    height = int(meta.get("height", 0))
    b_3857 = meta.get("bounds_3857")
    band_stats = meta.get("band_stats") or [[0.0, 255.0]] * 6

    if not gt or width <= 0 or height <= 0:
        return _transparent_tile_response()

    min_mx, min_my, max_mx, max_my = _tile_bounds_3857(z, x, y)
    if b_3857 and (max_mx < b_3857[0] or min_mx > b_3857[2] or max_my < b_3857[1] or min_my > b_3857[3]):
        return _transparent_tile_response()

    origin_x, px_w, rot_x, origin_y, rot_y, px_h = [float(v) for v in gt]
    det = px_w * px_h - rot_x * rot_y
    if abs(det) < 1e-18:
        return _transparent_tile_response()

    xs_3857 = min_mx + (np.arange(256, dtype=np.float64) + 0.5) * ((max_mx - min_mx) / 256.0)
    ys_3857 = max_my - (np.arange(256, dtype=np.float64) + 0.5) * ((max_my - min_my) / 256.0)
    grid_mx, grid_my = np.meshgrid(xs_3857, ys_3857)

    transformer = Transformer.from_crs("EPSG:3857", src_crs, always_xy=True)
    grid_sx, grid_sy = transformer.transform(grid_mx, grid_my)

    dx = grid_sx - origin_x
    dy = grid_sy - origin_y
    cols = np.floor((dx * px_h - dy * rot_x) / det).astype(np.int64)
    rows = np.floor((-dx * rot_y + dy * px_w) / det).astype(np.int64)

    valid = (cols >= 0) & (cols < width) & (rows >= 0) & (rows < height)
    if not valid.any():
        return _transparent_tile_response()

    r0, r1 = int(rows[valid].min()), int(rows[valid].max()) + 1
    c0, c1 = int(cols[valid].min()), int(cols[valid].max()) + 1
    win_w, win_h = max(1, c1 - c0), max(1, r1 - r0)
    step = max(1, math.ceil(max(win_w, win_h) / 512))

    patch = _open_raster_window(tif_path, (c0, r0, c1, r1), max_dim=512)
    ph, pw = patch.shape[:2]
    pr = np.clip(((rows[valid] - r0) * ph / win_h).astype(np.int64), 0, ph - 1)
    pc = np.clip(((cols[valid] - c0) * pw / win_w).astype(np.int64), 0, pw - 1)
    sampled = patch[pr, pc]

    channels = sampled.shape[1]
    rgba = np.zeros((256, 256, 4), dtype=np.uint8)

    def scale_channel(vals: np.ndarray, stat_idx: int) -> np.ndarray:
        lo, hi = band_stats[min(stat_idx, len(band_stats) - 1)]
        if hi <= lo:
            hi = lo + 1.0
        return np.clip((vals - lo) / (hi - lo) * 255.0, 0.0, 255.0).astype(np.uint8)

    alpha_vals = np.full(sampled.shape[0], 255, dtype=np.uint8)
    if channels == 4 and composite == "rgb":
        alpha_vals = np.where(sampled[:, 3] > 0, 255, 0).astype(np.uint8)

    if composite in {"ndvi", "ndre"} and channels >= 4:
        red_ch = sampled[:, 2 if composite == "ndvi" else min(3, channels - 1)]
        nir_ch = sampled[:, min(4, channels - 1) if channels >= 5 else 3]
        denom = nir_ch + red_ch
        nz = np.abs(denom) > 1e-6
        idx_val = np.zeros_like(red_ch)
        idx_val[nz] = (nir_ch[nz] - red_ch[nz]) / denom[nz]
        t_norm = np.clip((idx_val + 0.2) / 1.0, 0.0, 1.0)
        out_r = (230.0 * (1.0 - t_norm)).astype(np.uint8)
        out_g = (60.0 + 175.0 * t_norm).astype(np.uint8)
        out_b = (45.0 * (1.0 - t_norm)).astype(np.uint8)
    elif channels >= 3:
        if composite == "false_color" and channels >= 3:
            # Input order: Green, Red, Red Edge.
            # Display mapping: Red <- Red, Green <- Green, Blue <- Red Edge.
            out_r = scale_channel(sampled[:, 1], 1)
            out_g = scale_channel(sampled[:, 0], 0)
            out_b = scale_channel(sampled[:, 2], 2)
        elif composite == "cir" and channels >= 4:
            out_r = scale_channel(sampled[:, 3], 3)
            out_g = scale_channel(sampled[:, 0], 0)
            out_b = scale_channel(sampled[:, 1], 1)
        else:
            out_r = scale_channel(sampled[:, 0], 0)
            out_g = scale_channel(sampled[:, 1], 1)
            out_b = scale_channel(sampled[:, 2], 2)
    else:
        gray = scale_channel(sampled[:, 0], 0)
        out_r = out_g = out_b = gray

    # Pixels near absolute black are commonly NoData/empty orthomosaic pixels.
    # Make them transparent here so the browser doesn't scan 65,536 pixels
    # through Canvas for every requested map tile.
    black_pixels = (out_r <= 6) & (out_g <= 6) & (out_b <= 6)
    alpha_vals[black_pixels] = 0

    rgba[valid, 0] = out_r
    rgba[valid, 1] = out_g
    rgba[valid, 2] = out_b
    rgba[valid, 3] = alpha_vals

    buf = io.BytesIO()
    Image.fromarray(rgba, mode="RGBA").save(buf, format="PNG")
    return Response(
        buf.getvalue(),
        media_type="image/png",
        headers={"Cache-Control": "private, max-age=300"},
    )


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
        scan = Scan(
            id=scan_id,
            site_id=site.id,
            survey_id=survey_id,
            name=name,
            filename="synthetic-canopies.csv",
            raw_path=str(raw),
            analysis_path=str(analysis),
            source_sha256=hashlib.sha256(raw.read_bytes()).hexdigest(),
            point_count=metadata["point_count"],
            bounds=metadata["bounds"],
            attributes=metadata["attributes"],
            coordinate_state="referenced",
            crs="EPSG:32749",
            units="m",
            source_units="m",
            vertical_reference="synthetic local elevation; not surveyed",
            acquisition_type="mobile",
            acquired_at=db.get(Survey, survey_id).acquired_at,
            device="synthetic software fixture",
            axis_convention="x=east,y=north,z=up",
            manifest={**metadata, "analysis_complete": True, "preview_method": "deterministic bounded stratified sample", "warning": "Synthetic crowns and stems; no scientific validation"},
            is_demo=True,
            created_by="demo-seed",
        )
        db.add(scan)
        for tree_id, start, end, bounds in regions:
            db.add(TreeScanLink(scan_id=scan_id, tree_id=tree_id, kind="segment", bounds=[float(v) for v in bounds], point_indices=list(range(start, end)), segmentation_method="synthetic known membership", registration_version=0, status="approved", created_by="demo-seed", reviewed_by="demo-seed", review_reason="Synthetic membership for software verification"))
        db.commit()