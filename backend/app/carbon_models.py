"""Versioned carbon workflow records. JSON inputs are frozen when records are created."""
from sqlalchemy import Boolean, Column, Float, ForeignKey, Integer, JSON, String, Text, UniqueConstraint
from .db import Base


class CarbonModel(Base):
    __tablename__ = "carbon_model_versions"
    __table_args__ = (UniqueConstraint("site_id", "name", "version", name="uq_carbon_model_version"),)
    id = Column(String, primary_key=True)
    site_id = Column(String, ForeignKey("sites.id"), nullable=False, index=True)
    name = Column(String, nullable=False)
    version = Column(String, nullable=False)
    family = Column(String, nullable=False)
    parameters = Column(JSON, nullable=False, default=dict)
    species = Column(JSON, nullable=False, default=list)
    applicability = Column(JSON, nullable=False, default=dict)
    pool = Column(String, nullable=False)
    reference = Column(Text, nullable=False)
    status = Column(String, nullable=False, default="draft")
    is_demo = Column(Boolean, nullable=False, default=False)
    created_by = Column(String, nullable=False)
    created_at = Column(String, nullable=False)
    reviewed_by = Column(String, nullable=True)
    reviewed_at = Column(String, nullable=True)
    review_reason = Column(Text, nullable=True)


class CarbonRun(Base):
    __tablename__ = "carbon_runs"
    __table_args__ = (UniqueConstraint("site_id", "idempotency_key", name="uq_carbon_run_retry"),)
    id = Column(String, primary_key=True)
    site_id = Column(String, ForeignKey("sites.id"), nullable=False, index=True)
    survey_id = Column(String, ForeignKey("surveys.id"), nullable=False)
    model_id = Column(String, ForeignKey("carbon_model_versions.id"), nullable=False)
    idempotency_key = Column(String, nullable=False)
    status = Column(String, nullable=False)
    inputs = Column(JSON, nullable=False)
    diagnostics = Column(JSON, nullable=False, default=list)
    estimate_ids = Column(JSON, nullable=False, default=list)
    created_by = Column(String, nullable=False)
    created_at = Column(String, nullable=False)
    finished_at = Column(String, nullable=True)


class CarbonEstimate(Base):
    __tablename__ = "carbon_estimates"
    id = Column(String, primary_key=True)
    site_id = Column(String, ForeignKey("sites.id"), nullable=False, index=True)
    tree_id = Column(String, ForeignKey("trees.id"), nullable=False, index=True)
    survey_id = Column(String, ForeignKey("surveys.id"), nullable=False, index=True)
    observation_id = Column(String, ForeignKey("observations.id"), nullable=False)
    observation_revision = Column(Integer, nullable=False)
    model_id = Column(String, ForeignKey("carbon_model_versions.id"), nullable=False)
    run_id = Column(String, ForeignKey("carbon_runs.id"), nullable=True)
    supersedes_id = Column(String, nullable=True)
    pool = Column(String, nullable=False)
    biomass_kg = Column(Float, nullable=True)
    carbon_kg = Column(Float, nullable=True)
    stddev_kg = Column(Float, nullable=True)
    units = Column(String, nullable=False, default="kgC")
    uncertainty = Column(JSON, nullable=False)
    provenance = Column(JSON, nullable=False)
    quality_flags = Column(JSON, nullable=False, default=list)
    status = Column(String, nullable=False, default="draft")
    is_demo = Column(Boolean, nullable=False, default=False)
    created_by = Column(String, nullable=False)
    created_at = Column(String, nullable=False)
    reviewed_by = Column(String, nullable=True)
    reviewed_at = Column(String, nullable=True)
    review_reason = Column(Text, nullable=True)


class CarbonBaseline(Base):
    __tablename__ = "carbon_baselines"
    id = Column(String, primary_key=True)
    site_id = Column(String, ForeignKey("sites.id"), nullable=False, index=True)
    survey_id = Column(String, ForeignKey("surveys.id"), nullable=False)
    name = Column(String, nullable=False)
    version = Column(Integer, nullable=False)
    estimate_ids = Column(JSON, nullable=False)
    snapshot = Column(JSON, nullable=False)
    approved_by = Column(String, nullable=False)
    approved_at = Column(String, nullable=False)
    is_demo = Column(Boolean, nullable=False)


class CarbonReport(Base):
    __tablename__ = "carbon_reports"
    id = Column(String, primary_key=True)
    site_id = Column(String, ForeignKey("sites.id"), nullable=False, index=True)
    baseline_id = Column(String, ForeignKey("carbon_baselines.id"), nullable=False)
    survey_id = Column(String, ForeignKey("surveys.id"), nullable=False)
    name = Column(String, nullable=False)
    snapshot = Column(JSON, nullable=False)
    snapshot_sha256 = Column(String, nullable=False)
    created_by = Column(String, nullable=False)
    created_at = Column(String, nullable=False)
    status = Column(String, nullable=False)
    is_demo = Column(Boolean, nullable=False)
