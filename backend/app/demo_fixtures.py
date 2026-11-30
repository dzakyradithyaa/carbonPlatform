"""Explicit cleanup of synthetic demonstration fixtures only.

This module deliberately does not delete the demo site or its surveys. It only
removes rows which are positively identified as seeded synthetic fixtures,
leaving user-uploaded/manual inventory, sites, surveys, and audit history intact.
"""
from __future__ import annotations

import shutil
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from .auth import ensure_site_access, require_reviewer
from .db import ASSET_DIR, get_db
from .models import (
    Attachment,
    AuditEvent,
    Observation,
    Site,
    Tree,
    TreeGeometryRevision,
)
from .fieldwork import PlotTreeRecord
from .lidar import Registration, Scan, ScanAnnotation, TreeScanLink
from .jobs import ProcessingJob
from .carbon_models import CarbonBaseline, CarbonEstimate, CarbonModel, CarbonReport, CarbonRun

router = APIRouter(prefix="/api", tags=["demo fixtures"])


def _demo_tree_ids(db: Session, site_id: str) -> list[str]:
    return list(db.scalars(
        select(Tree.id).where(
            Tree.site_id == site_id,
            Tree.id.like("demo-tree-%"),
        )
    ))


def _demo_scan_ids(db: Session, site_id: str) -> list[str]:
    return list(db.scalars(
        select(Scan.id).where(Scan.site_id == site_id, Scan.is_demo.is_(True))
    ))


def _counts(db: Session, site_id: str) -> dict:
    tree_ids = _demo_tree_ids(db, site_id)
    scan_ids = _demo_scan_ids(db, site_id)
    model_ids = list(db.scalars(
        select(CarbonModel.id).where(
            CarbonModel.site_id == site_id,
            CarbonModel.is_demo.is_(True),
        )
    ))
    return {
        "site_id": site_id,
        "trees": len(tree_ids),
        "scans": len(scan_ids),
        "carbon_models": len(model_ids),
        # Only estimates explicitly marked as seeded demo data are candidates.
        # User-created analysis results must survive even when they reference a
        # demo-site tree or a demo model selected for a real analysis.
        "carbon_estimates": db.scalar(select(func.count()).select_from(CarbonEstimate).where(
            CarbonEstimate.site_id == site_id,
            CarbonEstimate.is_demo.is_(True),
        )) or 0,
        "warning": "Hanya data sintetis bawaan aplikasi yang akan dihapus. Data impor/manual, situs, survei, dan riwayat audit dipertahankan.",
    }


def _get_demo_site(db: Session, user, site_id: str) -> Site:
    site = db.get(Site, site_id)
    if site is None:
        raise HTTPException(404, "Situs tidak ditemukan.")
    ensure_site_access(db, user, site_id)
    if not site.is_demo:
        raise HTTPException(409, "Pembersihan ini hanya tersedia untuk situs demonstrasi yang ditandai is_demo.")
    return site


@router.get("/sites/{site_id}/demo-fixtures")
def demo_fixture_summary(
    site_id: str,
    user=Depends(require_reviewer),
    db: Session = Depends(get_db),
):
    _get_demo_site(db, user, site_id)
    return _counts(db, site_id)


@router.delete("/sites/{site_id}/demo-fixtures")
def delete_demo_fixtures(
    site_id: str,
    user=Depends(require_reviewer),
    db: Session = Depends(get_db),
):
    """Remove seeded records without deleting imported or manually created trees."""
    _get_demo_site(db, user, site_id)

    tree_ids = _demo_tree_ids(db, site_id)
    scan_ids = _demo_scan_ids(db, site_id)
    model_ids = list(db.scalars(
        select(CarbonModel.id).where(
            CarbonModel.site_id == site_id,
            CarbonModel.is_demo.is_(True),
        )
    ))

    # Never remove a scan while its worker may be writing index data.
    if scan_ids:
        pending = list(db.scalars(select(ProcessingJob).where(
            ProcessingJob.site_id == site_id,
            ProcessingJob.scan_id.in_(scan_ids),
            ProcessingJob.status.in_(["queued", "running"]),
        )))
        if pending:
            raise HTTPException(
                409,
                "Ada pemrosesan LiDAR demonstrasi yang masih berjalan/menunggu. Tunggu hingga selesai, lalu ulangi pembersihan.",
            )

    # Preserve references to files until the database transaction succeeds.
    attachment_paths = list(db.scalars(select(Attachment.stored_path).where(
        Attachment.tree_id.in_(tree_ids) if tree_ids else False
    )))

    # Carbon snapshots/reports depend logically on their demo estimates/models.
    db.execute(delete_stmt(CarbonReport).where(
        CarbonReport.site_id == site_id,
        CarbonReport.is_demo.is_(True),
    ))
    db.execute(delete_stmt(CarbonBaseline).where(
        CarbonBaseline.site_id == site_id,
        CarbonBaseline.is_demo.is_(True),
    ))
    # Do not infer that a calculation result is demo data from its tree/model
    # relation. Analysis runs created by users may legitimately use seeded
    # inventory or a seeded template and must remain in history.
    db.execute(delete_stmt(CarbonEstimate).where(
        CarbonEstimate.site_id == site_id,
        CarbonEstimate.is_demo.is_(True),
    ))
    db.execute(delete_stmt(CarbonRun).where(
        CarbonRun.site_id == site_id,
        CarbonRun.idempotency_key.like("demo-%"),
    ))
    if model_ids:
        db.execute(delete_stmt(CarbonModel).where(CarbonModel.id.in_(model_ids)))

    # Demo LiDAR scans: remove links, annotations, registrations and jobs first.
    if scan_ids:
        db.execute(delete_stmt(ProcessingJob).where(ProcessingJob.site_id == site_id, ProcessingJob.scan_id.in_(scan_ids)))
        db.execute(delete_stmt(Registration).where(Registration.scan_id.in_(scan_ids)))
        db.execute(delete_stmt(TreeScanLink).where(TreeScanLink.scan_id.in_(scan_ids)))
        db.execute(delete_stmt(ScanAnnotation).where(ScanAnnotation.scan_id.in_(scan_ids)))
    if tree_ids:
        db.execute(delete_stmt(TreeScanLink).where(TreeScanLink.tree_id.in_(tree_ids)))
        # Keep annotations on real scans, but detach the synthetic tree reference.
        db.execute(
            update(ScanAnnotation)
            .where(ScanAnnotation.tree_id.in_(tree_ids))
            .values(tree_id=None)
        )

    # Tree-linked plot tallies and files.
    if tree_ids:
        db.execute(delete_stmt(PlotTreeRecord).where(PlotTreeRecord.tree_id.in_(tree_ids)))
        db.execute(delete_stmt(Attachment).where(Attachment.tree_id.in_(tree_ids)))

        observation_ids = list(db.scalars(select(Observation.id).where(Observation.tree_id.in_(tree_ids))))
        if observation_ids:
            # Remove self-FK edges first so revision chains can be deleted safely.
            db.execute(update(Observation).where(Observation.supersedes_id.in_(observation_ids)).values(supersedes_id=None))
            db.execute(update(Observation).where(Observation.id.in_(observation_ids)).values(supersedes_id=None))
        db.execute(delete_stmt(Observation).where(Observation.tree_id.in_(tree_ids)))
        db.execute(delete_stmt(TreeGeometryRevision).where(TreeGeometryRevision.tree_id.in_(tree_ids)))
        # Audit history remains queryable but no longer points to a deleted tree row.
        db.execute(update(AuditEvent).where(AuditEvent.tree_id.in_(tree_ids)).values(tree_id=None))
        db.execute(delete_stmt(Tree).where(Tree.id.in_(tree_ids)))

    # Delete the scan rows only after all scan-level dependants have been removed.
    if scan_ids:
        db.execute(delete_stmt(Scan).where(Scan.id.in_(scan_ids)))

    db.commit()

    # File deletion happens after commit; a file cleanup failure must not roll back DB work.
    for relative in attachment_paths:
        try:
            target = (ASSET_DIR / relative).resolve()
            if target.is_relative_to(ASSET_DIR.resolve()) and target.is_file():
                target.unlink()
        except OSError:
            pass
    removed_scan_dirs = 0
    for scan_id in scan_ids:
        try:
            directory = (ASSET_DIR / "lidar" / scan_id).resolve()
            if directory.is_relative_to((ASSET_DIR / "lidar").resolve()) and directory.exists():
                shutil.rmtree(directory)
                removed_scan_dirs += 1
        except OSError:
            pass

    return {
        "ok": True,
        "trees_deleted": len(tree_ids),
        "scans_deleted": len(scan_ids),
        "carbon_models_deleted": len(model_ids),
        "attachment_files_deleted": len(attachment_paths),
        "scan_directories_deleted": removed_scan_dirs,
        "preserved": ["data impor/manual", "situs", "survei", "plot lapangan", "riwayat audit"],
    }


def delete_stmt(model):
    # Small wrapper keeps SQLAlchemy 2.x statement construction uniform.
    from sqlalchemy import delete
    return delete(model)
