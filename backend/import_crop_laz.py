"""Local, idempotent import of the supplied crop into an undated inspection workspace.

This uses the application's validated streaming intake and normal indexing queue.
An empty date deliberately records an unknown acquisition date; the existing UI
displays it as a dash. The draft survey is only an inspection grouping, not a
dated field campaign. No measurements or research estimates are created.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from time import perf_counter

import laspy
from pyproj import CRS, Transformer
from sqlalchemy import select

from app.db import ASSET_DIR, SessionLocal
from app import lidar_io
from app.lidar import Scan, check_site_location
from app.jobs import ProcessingJob
from app.models import AuditEvent, Membership, Site, Survey, User


SOURCE = Path(__file__).resolve().parents[2] / "crop_classified_utm49s.laz"
REPORT = SOURCE.parent / "outputs" / "lidar-overview" / "app-import.json"
ACTOR = "demo-researcher"


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def report(scan, job):
    result = {"site_id": scan.site_id, "survey_id": scan.survey_id, "scan_id": scan.id,
              "point_count": scan.point_count, "source_sha256": scan.source_sha256,
              "acquisition_date": None, "job_id": job.id if job else None,
              "url": f"http://127.0.0.1:8000/?page=lidar&site={scan.site_id}&survey={scan.survey_id}"}
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    REPORT.write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps(result, indent=2), flush=True)


def main():
    started = perf_counter()
    with SessionLocal() as db:
        user = db.get(User, ACTOR)
        if not user or not user.active or user.role not in {"researcher", "admin"}:
            raise RuntimeError("An active local researcher account is required")
    print("Checking original LAZ checksum and coordinate frame...", flush=True)
    source_hash = digest(SOURCE)
    with SessionLocal() as db:
        existing = db.scalar(select(Scan).where(Scan.source_sha256 == source_hash))
        if existing:
            job = db.scalar(select(ProcessingJob).where(ProcessingJob.scan_id == existing.id))
            print("This exact source is already imported; reusing it.", flush=True)
            report(existing, job)
            return
    with laspy.open(SOURCE) as source:
        header = source.header
        crs = header.parse_crs()
        if not crs or not crs.equals(CRS.from_epsg(32749)):
            raise ValueError("Source CRS does not match verified EPSG:32749")
        center = (header.mins + header.maxs) / 2
        transformer = Transformer.from_crs(crs, 4326, always_xy=True)
        lon, lat = transformer.transform(center[0], center[1])
        corners = [(header.mins[0], header.mins[1]), (header.maxs[0], header.mins[1]),
                   (header.maxs[0], header.maxs[1]), (header.mins[0], header.maxs[1])]
        ring = [list(transformer.transform(x, y)) for x, y in corners]
        boundary = {"type": "Polygon", "coordinates": [[*ring, ring[0]]]}
        file_creation_date = str(header.creation_date)
        expected_count = header.point_count

    key = source_hash[:12]
    scan_id, site_id, survey_id = f"scan-crop-utm49s-{key}", f"site-crop-utm49s-{key}", f"survey-crop-utm49s-{key}"
    directory = ASSET_DIR / "lidar" / scan_id
    directory.mkdir(parents=True, exist_ok=True)
    raw, analysis, prepared = directory / "source.laz", directory / "analysis.f64", directory / "intake.json"
    if not raw.exists():
        print("Preserving the original 573 MB LAZ in app storage...", flush=True)
        with SOURCE.open("rb") as src, raw.open("xb") as dst:
            while block := src.read(8 * 1024 * 1024):
                dst.write(block)
    if digest(raw) != source_hash:
        raise RuntimeError("The stored source checksum does not match; existing files were retained")
    if prepared.exists():
        metadata = json.loads(prepared.read_text(encoding="utf-8"))
        if analysis.stat().st_size != expected_count * 80 or digest(analysis) != metadata["analysis_sha256"]:
            raise RuntimeError("Previously prepared analysis failed integrity verification")
    else:
        # Larger batches reduce LAZ decoder overhead; normalization is unchanged.
        lidar_io.CHUNK = 500_000
        original_chunks = lidar_io.las_chunks
        def progress_chunks(path, declared_crs):
            total = 0
            for points in original_chunks(path, declared_crs):
                total += len(points)
                yield points
                if total % 5_000_000 == 0 or total == expected_count:
                    print(f"Normalized {total:,} / {expected_count:,} points", flush=True)
        lidar_io.las_chunks = progress_chunks
        metadata = lidar_io.ingest(raw, analysis, coordinate_state="referenced", crs="EPSG:32749", units="m")
        if metadata["point_count"] != expected_count or analysis.stat().st_size != expected_count * 80:
            raise RuntimeError("Analysis count does not match source header")
        prepared.write_text(json.dumps(metadata, indent=2), encoding="utf-8")

    note = ("Inspection workspace for crop_classified_utm49s.laz. Acquisition date, acquisition type, "
            "sensor, vertical datum, and registration accuracy are unknown. The LAS creation date "
            f"{file_creation_date} is a file-processing date, not an asserted survey date. "
            "Boundary is the point-cloud bounding rectangle, not a surveyed site boundary.")
    with SessionLocal() as db:
        site = Site(id=site_id, name="Crop LAZ · UTM 49S", description=note,
                    longitude=lon, latitude=lat, boundary=boundary, is_demo=False)
        db.add(site)
        db.flush()
        db.add(Membership(user_id=ACTOR, site_id=site_id))
        survey = Survey(id=survey_id, site_id=site_id,
                        name="Inspeksi LAZ · tanggal akuisisi belum diketahui",
                        acquired_at="", status="draft", notes=note, coverage=boundary, is_demo=False)
        db.add(survey)
        db.flush()
        check_site_location(db, site_id, "EPSG:32749", metadata["bounds"])
        manifest = {**metadata, "source_bytes": raw.stat().st_size, "axis_map": {},
                    "preview_method": "deterministic bounded stratified sample", "analysis_complete": True,
                    "acquisition_date_status": "unknown", "source_file_creation_date": file_creation_date,
                    "import_method": "local source file through app.lidar_io.ingest", "inspection_only": True}
        scan = Scan(id=scan_id, site_id=site_id, survey_id=survey_id, name=SOURCE.stem,
                    filename=SOURCE.name, raw_path=str(raw), analysis_path=str(analysis),
                    source_sha256=source_hash, point_count=metadata["point_count"], bounds=metadata["bounds"],
                    attributes=metadata["attributes"], coordinate_state="referenced", crs="EPSG:32749",
                    units="m", source_units="m", vertical_reference="unknown", acquisition_type="unknown",
                    acquired_at="", device="unknown", axis_convention="x=east,y=north,z=up",
                    manifest=manifest, is_demo=False, created_by=ACTOR)
        db.add(scan)
        job = ProcessingJob(site_id=site_id, scan_id=scan_id,
                            inputs={"analysis_sha256": metadata["analysis_sha256"], "point_count": metadata["point_count"]},
                            created_by=ACTOR)
        db.add(job)
        db.add(AuditEvent(site_id=site_id, actor_id=ACTOR, action="scan.imported",
                          after={"scan_id": scan_id, "survey_id": survey_id, "source_sha256": source_hash,
                                 "point_count": metadata["point_count"], "acquisition_date": None},
                          reason="User requested import of the supplied LAZ for interactive viewing; unknown acquisition date retained."))
        db.commit()
        print(f"Imported all points in {perf_counter()-started:.1f}s. Spatial index queued.", flush=True)
        report(scan, job)


if __name__ == "__main__":
    main()
