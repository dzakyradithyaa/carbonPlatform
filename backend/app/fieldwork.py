"""Field survey protocol: sample plots and AGB/SOC tally sheets.

Implements the TNTP 2026 carbon survey protocol: nested 20 x 20 m and 20 x 50 m
vegetation plots measured from a GPS corner, and soil organic carbon sampling.
AGB tally rows become ordinary trees and draft observations, so the existing
review, map, carbon and report workflows apply to them unchanged. Soil samples
are recorded in the field first; laboratory values (BD, OC, texture) may be
added later. SOC stock is only derived when every required input is present.
"""
import csv
import io
import math
import re
from datetime import date
from typing import Literal
from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile
from pydantic import Field, ValidationError, field_validator, model_validator
from pyproj import Geod, Transformer
from pyproj.exceptions import CRSError, ProjError
from sqlalchemy import Boolean, Float, ForeignKey, Integer, JSON, String, Text, UniqueConstraint, func, select
from sqlalchemy.orm import Mapped, Session, mapped_column
from .auth import current_user, ensure_site_access, require_editor
from .core import audit, check_revision, geometry_revision, get_survey, latest_observations, safe_csv_cell, serialize
from .db import Base, get_db
from .models import Observation, Site, Survey, Tree, User, now, uid
from .schemas import Condition, Input

router = APIRouter(prefix="/api/fieldwork")
_geod = Geod(ellps="WGS84")

# Protocol plot design. Snapshotted onto each plot so later protocol changes
# never reinterpret plots that were already measured.
PLOT_DESIGN = {"width_m": 20.0, "small_length_m": 20.0, "large_length_m": 50.0, "small_min_dbh_cm": 20.0, "large_min_dbh_cm": 30.0}
UNIDENTIFIED = "Belum teridentifikasi"
CRS_PATTERN = r"^EPSG:(4326|32[67](0[1-9]|[1-5][0-9]|60))$"

EQUIPMENT = [
    {"group": "umum", "label": "Peralatan umum lapangan", "items": [
        ["boots", "Sepatu boots"], ["celana", "Celana panjang"], ["baju", "Baju lengan panjang"], ["sarung_tangan", "Sarung tangan"],
        ["pelindung_kepala", "Pelindung kepala (topi/helm)"], ["jas_hujan", "Jas hujan"], ["p3k", "P3K"], ["komunikasi", "Alat komunikasi (HP/HT)"],
        ["logistik", "Logistik pendukung"], ["kendaraan", "Kendaraan/klotok"]]},
    {"group": "soc", "label": "Pengukuran SOC", "items": [
        ["bor_gambut", "Bor gambut"], ["bor_tanah", "Bor tanah"], ["ring_sampel", "Ring sampel (BD)"], ["pita_ukur_soc", "Pita ukur"],
        ["kamera_soc", "Kamera"], ["gps_soc", "GPS handheld/Avenza"], ["pisau_soc", "Pisau"], ["notebook_soc", "Notebook dan alat tulis"],
        ["plester_soc", "Plester"], ["label_soc", "Stiker label"], ["container_soc", "Container box, plastic wrap"]]},
    {"group": "agb", "label": "Pengukuran AGB", "items": [
        ["pita_dbh", "Pita ukur (DBH)"], ["clinometer", "Clinometer"], ["range_finder", "Range finder"], ["kompas", "Kompas"],
        ["pita_penanda", "Pita penanda pohon"], ["kamera_agb", "Kamera"], ["gps_agb", "GPS handheld/Avenza"], ["pisau_agb", "Pisau"],
        ["notebook_agb", "Notebook"], ["plester_agb", "Plester"], ["spidol", "Spidol"], ["tali", "Tali pembuatan plot"]]},
]

TNTP_TEMPLATE = {
    "key": "tntp-2026",
    "name": "Protokol Survei Karbon TNTP 2026",
    "location": "Sebagian wilayah Balai Taman Nasional Tanjung Puting, Kalimantan Tengah",
    "period_start": "2026-06-30",
    "period_end": "2026-07-04",
    "coordinate_crs": "EPSG:32749",
    "design": PLOT_DESIGN,
    "plots": [{"code": f"T{number}", "name": f"Titik {number}", "planned_day": day} for number, day in ((1, 2), (2, 2), (3, 3), (4, 3), (5, 3), (6, 4), (7, 4))],
    "schedule": [
        {"day": 1, "activity": "Kedatangan tim", "location": "Bandara Pangkalan Bun – Kumai – Camp Tanjung Harapan"},
        {"day": 2, "activity": "Tim UAV: pemotretan udara area kajian dan pre-processing orthophoto", "location": "Camp Tanjung Harapan; tentatif area potensial VTOL"},
        {"day": 3, "activity": "Tim UAV: pemotretan udara area kajian dan pre-processing orthophoto", "location": "Camp Tanjung Harapan; tentatif area potensial VTOL"},
        {"day": 2, "activity": "Tim sampling: plotting titik, DBH & tinggi (plot 20×20 m), sampel SOC", "location": "Titik 1, 2"},
        {"day": 3, "activity": "Tim sampling: plotting titik, DBH & tinggi (plot 20×20 m), sampel SOC", "location": "Titik 3, 4, 5"},
        {"day": 4, "activity": "Tim sampling: plotting titik, DBH & tinggi (plot 20×20 m), sampel SOC", "location": "Titik 6, 7"},
        {"day": 5, "activity": "Kepulangan tim (hari 6 jika tidak terkejar)", "location": "Camp Tanjung Harapan – Kumai – Bandara Pangkalan Bun"},
    ],
    "team": [
        {"role": "Ketua tim", "names": "Bu Maura", "tasks": "Koordinasi tim internal; koordinasi dan perizinan dengan BTN Tanjung Puting; akomodasi dan transportasi; penanggung jawab pelaksanaan survei"},
        {"role": "Tim UAV", "names": "Abdul Majid, Syahrijal", "tasks": "Perencanaan jalur terbang; persiapan wahana dan sensor; orthophoto mosaic hasil pemotretan udara"},
        {"role": "Surveyor AGB vegetasi", "names": "M. Faris Najib, Pendi Tri Sutrisno", "tasks": "Pengukuran DBH dan tinggi pohon; plotting koordinat dan square plot; pencatatan hasil"},
        {"role": "Surveyor SOC tanah", "names": "Pendi Tri Sutrisno, Fauzan M. Rafi", "tasks": "Pemilihan lokasi sampel; pengukuran kedalaman tanah; pengemasan sampel BD, ash content, C-organik; pencatatan hasil"},
        {"role": "Field guide", "names": "Tim BTN Tanjung Puting (2 orang)", "tasks": "Memastikan rute menuju titik sampel; membantu pengambilan sampel"},
    ],
    "equipment": EQUIPMENT,
}
EQUIPMENT_KEYS = {key for group in EQUIPMENT for key, _ in group["items"]}


class SurveyProtocol(Base):
    __tablename__ = "survey_protocols"
    survey_id: Mapped[str] = mapped_column(ForeignKey("surveys.id"), primary_key=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"), index=True)
    template_key: Mapped[str] = mapped_column(String(40), default="")
    name: Mapped[str] = mapped_column(String(180))
    period_start: Mapped[str] = mapped_column(String(10), default="")
    period_end: Mapped[str] = mapped_column(String(10), default="")
    team: Mapped[list] = mapped_column(JSON, default=list)
    schedule: Mapped[list] = mapped_column(JSON, default=list)
    equipment: Mapped[dict] = mapped_column(JSON, default=dict)
    revision: Mapped[int] = mapped_column(Integer, default=1)
    updated_by: Mapped[str] = mapped_column(ForeignKey("users.id"))
    updated_at: Mapped[str] = mapped_column(String(40), default=now)


class SamplePlot(Base):
    __tablename__ = "sample_plots"
    __table_args__ = (UniqueConstraint("survey_id", "code", name="uq_sample_plot_code"),)
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"), index=True)
    survey_id: Mapped[str] = mapped_column(ForeignKey("surveys.id"), index=True)
    code: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(180), default="")
    planned_day: Mapped[int | None] = mapped_column(Integer, nullable=True)
    status: Mapped[str] = mapped_column(String(24), default="planned")
    # Origin corner (0, 0) of the plot. The entered coordinate is preserved as typed.
    longitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    latitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    coordinate_crs: Mapped[str] = mapped_column(String(20), default="EPSG:4326")
    coordinate_x: Mapped[float | None] = mapped_column(Float, nullable=True)
    coordinate_y: Mapped[float | None] = mapped_column(Float, nullable=True)
    position_accuracy_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    bearing_deg: Mapped[float] = mapped_column(Float, default=90.0)
    large_plot_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    design: Mapped[dict] = mapped_column(JSON, default=lambda: dict(PLOT_DESIGN))
    soil_type: Mapped[str] = mapped_column(String(24), default="unknown")
    vegetation_class: Mapped[str] = mapped_column(String(120), default="")
    measured_on: Mapped[str] = mapped_column(String(10), default="")
    agb_measurers: Mapped[str] = mapped_column(String(400), default="")
    soc_measurers: Mapped[str] = mapped_column(String(400), default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    revision: Mapped[int] = mapped_column(Integer, default=1)
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[str] = mapped_column(String(40), default=now)


class PlotTreeRecord(Base):
    __tablename__ = "plot_tree_records"
    __table_args__ = (UniqueConstraint("plot_id", "row_no", name="uq_plot_tree_row"), UniqueConstraint("plot_id", "tree_id", name="uq_plot_tree"))
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    plot_id: Mapped[str] = mapped_column(ForeignKey("sample_plots.id"), index=True)
    tree_id: Mapped[str] = mapped_column(ForeignKey("trees.id"), index=True)
    created_tree: Mapped[bool] = mapped_column(Boolean, default=True)
    row_no: Mapped[int] = mapped_column(Integer)
    # Nullable untuk inventaris yang hanya memiliki koordinat individu WGS84
    # atau hanya titik pusat plot; tampilan lapangan tidak boleh menganggapnya 0,0.
    x_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    y_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    circumference_cm: Mapped[float | None] = mapped_column(Float, nullable=True)
    height_method: Mapped[str] = mapped_column(String(40), default="range_finder")
    removed_at: Mapped[str | None] = mapped_column(String(40), nullable=True)
    removed_reason: Mapped[str] = mapped_column(Text, default="")
    revision: Mapped[int] = mapped_column(Integer, default=1)
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[str] = mapped_column(String(40), default=now)


class SoilSample(Base):
    __tablename__ = "soil_samples"
    __table_args__ = (UniqueConstraint("plot_id", "row_no", name="uq_soil_sample_row"), UniqueConstraint("plot_id", "sample_code", name="uq_soil_sample_code"))
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    plot_id: Mapped[str] = mapped_column(ForeignKey("sample_plots.id"), index=True)
    row_no: Mapped[int] = mapped_column(Integer)
    sample_code: Mapped[str] = mapped_column(String(80))
    photo_code: Mapped[str] = mapped_column(String(120), default="")
    soil_type: Mapped[str] = mapped_column(String(24), default="unknown")
    depth_top_cm: Mapped[float | None] = mapped_column(Float, nullable=True)
    depth_bottom_cm: Mapped[float | None] = mapped_column(Float, nullable=True)
    bulk_density_g_cm3: Mapped[float | None] = mapped_column(Float, nullable=True)
    organic_carbon_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    sand_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    silt_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    clay_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    ash_content_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    collected_on: Mapped[str] = mapped_column(String(10), default="")
    collected_by: Mapped[str] = mapped_column(String(400), default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    removed_at: Mapped[str | None] = mapped_column(String(40), nullable=True)
    removed_reason: Mapped[str] = mapped_column(Text, default="")
    revision: Mapped[int] = mapped_column(Integer, default=1)
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[str] = mapped_column(String(40), default=now)


PlotStatus = Literal["planned", "in_progress", "completed", "skipped"]
SoilType = Literal["mineral", "peat", "unknown"]
HeightMethod = Literal["range_finder", "clinometer", "estimated", "not_measured"]


def blank_date(value):
    return None if isinstance(value, str) and not value.strip() else value


class TeamMember(Input):
    role: str = Field(min_length=1, max_length=120)
    names: str = Field(default="", max_length=400)
    tasks: str = Field(default="", max_length=2000)


class ScheduleItem(Input):
    day: int = Field(ge=1, le=60)
    activity: str = Field(min_length=1, max_length=400)
    location: str = Field(default="", max_length=400)


class ProtocolInput(Input):
    revision: int | None = Field(default=None, ge=1)
    name: str = Field(min_length=1, max_length=180)
    period_start: date | None = None
    period_end: date | None = None
    team: list[TeamMember] = Field(default_factory=list, max_length=50)
    schedule: list[ScheduleItem] = Field(default_factory=list, max_length=100)
    equipment: dict[str, bool] = Field(default_factory=dict)
    _dates = field_validator("period_start", "period_end", mode="before")(blank_date)

    @model_validator(mode="after")
    def consistent(self):
        if self.period_start and self.period_end and self.period_end < self.period_start:
            raise ValueError("The survey period must end on or after its start date")
        unknown = set(self.equipment) - EQUIPMENT_KEYS
        if unknown:
            raise ValueError("Unknown equipment items: " + ", ".join(sorted(unknown)[:10]))
        return self


class PlotFields(Input):
    name: str | None = Field(default=None, max_length=180)
    planned_day: int | None = Field(default=None, ge=1, le=60)
    status: PlotStatus | None = None
    coordinate_crs: str | None = Field(default=None, pattern=CRS_PATTERN)
    coordinate_x: float | None = None
    coordinate_y: float | None = None
    position_accuracy_m: float | None = Field(default=None, ge=0, le=10000)
    bearing_deg: float | None = Field(default=None, ge=0, lt=360)
    large_plot_enabled: bool | None = None
    soil_type: SoilType | None = None
    vegetation_class: str | None = Field(default=None, max_length=120)
    measured_on: date | None = None
    agb_measurers: str | None = Field(default=None, max_length=400)
    soc_measurers: str | None = Field(default=None, max_length=400)
    notes: str | None = Field(default=None, max_length=20000)
    _dates = field_validator("measured_on", mode="before")(blank_date)


class PlotInput(PlotFields):
    survey_id: str
    code: str = Field(min_length=1, max_length=40, pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]*$")


class PlotPatch(PlotFields):
    revision: int = Field(ge=1)
    reason: str = Field(min_length=3, max_length=2000)
    code: str | None = Field(default=None, min_length=1, max_length=40, pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]*$")


class TreeRowInput(Input):
    tag: str = Field(default="", max_length=80)
    species: str = Field(default="", max_length=180)
    x_m: float = Field(ge=0, le=1000)
    y_m: float = Field(ge=0, le=1000)
    dbh_cm: float | None = Field(default=None, gt=0, le=1000)
    circumference_cm: float | None = Field(default=None, gt=0, le=3200)
    height_m: float | None = Field(default=None, gt=0, le=150)
    height_method: HeightMethod = "range_finder"
    condition: Condition = "alive"
    observed_at: date | None = None
    missing_reason: str = Field(default="", max_length=2000)
    notes: str = Field(default="", max_length=20000)
    _dates = field_validator("observed_at", mode="before")(blank_date)


class TreeRowPatch(Input):
    revision: int = Field(ge=1)
    reason: str = Field(min_length=3, max_length=2000)
    tag: str | None = Field(default=None, min_length=1, max_length=80)
    species: str | None = Field(default=None, max_length=180)
    x_m: float | None = Field(default=None, ge=0, le=1000)
    y_m: float | None = Field(default=None, ge=0, le=1000)
    dbh_cm: float | None = Field(default=None, gt=0, le=1000)
    circumference_cm: float | None = Field(default=None, gt=0, le=3200)
    height_m: float | None = Field(default=None, gt=0, le=150)
    height_method: HeightMethod | None = None
    condition: Condition | None = None
    observed_at: date | None = None
    missing_reason: str | None = Field(default=None, max_length=2000)
    notes: str | None = Field(default=None, max_length=20000)


class SoilSampleInput(Input):
    sample_code: str = Field(default="", max_length=80)
    photo_code: str = Field(default="", max_length=120)
    soil_type: SoilType | None = None
    depth_top_cm: float | None = Field(default=None, ge=0, le=1500)
    depth_bottom_cm: float | None = Field(default=None, gt=0, le=1500)
    bulk_density_g_cm3: float | None = Field(default=None, gt=0, le=2.65)
    organic_carbon_pct: float | None = Field(default=None, ge=0, le=100)
    sand_pct: float | None = Field(default=None, ge=0, le=100)
    silt_pct: float | None = Field(default=None, ge=0, le=100)
    clay_pct: float | None = Field(default=None, ge=0, le=100)
    ash_content_pct: float | None = Field(default=None, ge=0, le=100)
    collected_on: date | None = None
    collected_by: str = Field(default="", max_length=400)
    notes: str = Field(default="", max_length=20000)
    _dates = field_validator("collected_on", mode="before")(blank_date)

    @model_validator(mode="after")
    def consistent(self):
        if self.depth_top_cm is not None and self.depth_bottom_cm is not None and self.depth_bottom_cm <= self.depth_top_cm:
            raise ValueError("Sample bottom depth must be deeper than its top depth")
        texture = [self.sand_pct, self.silt_pct, self.clay_pct]
        if all(value is not None for value in texture) and not 98 <= sum(texture) <= 102:
            raise ValueError(f"Sand, silt and clay must total 100% (±2); they total {sum(texture):g}%")
        return self


class SoilSamplePatch(Input):
    revision: int = Field(ge=1)
    reason: str = Field(min_length=3, max_length=2000)
    sample_code: str | None = Field(default=None, min_length=1, max_length=80)
    photo_code: str | None = Field(default=None, max_length=120)
    soil_type: SoilType | None = None
    depth_top_cm: float | None = Field(default=None, ge=0, le=1500)
    depth_bottom_cm: float | None = Field(default=None, gt=0, le=1500)
    bulk_density_g_cm3: float | None = Field(default=None, gt=0, le=2.65)
    organic_carbon_pct: float | None = Field(default=None, ge=0, le=100)
    sand_pct: float | None = Field(default=None, ge=0, le=100)
    silt_pct: float | None = Field(default=None, ge=0, le=100)
    clay_pct: float | None = Field(default=None, ge=0, le=100)
    ash_content_pct: float | None = Field(default=None, ge=0, le=100)
    collected_on: date | None = None
    collected_by: str | None = Field(default=None, max_length=400)
    notes: str | None = Field(default=None, max_length=20000)
    _dates = field_validator("collected_on", mode="before")(blank_date)


class RemovalInput(Input):
    revision: int = Field(ge=1)
    reason: str = Field(min_length=3, max_length=2000)


# ---------------------------------------------------------------- helpers

def unprocessable(error):
    if isinstance(error, ValidationError):
        return HTTPException(422, "; ".join(f"{'.'.join(str(p) for p in item['loc']) or 'record'}: {item['msg'].removeprefix('Value error, ')}" for item in error.errors()))
    return HTTPException(422, str(error))


def to_wgs84(crs, x, y):
    if crs == "EPSG:4326":
        if not (-180 <= x <= 180 and -90 <= y <= 90):
            raise ValueError("WGS84 coordinates require X = longitude (−180…180) and Y = latitude (−90…90)")
        return x, y
    if not (100_000 <= x <= 900_000 and 0 <= y <= 10_000_000):
        raise ValueError("UTM coordinates are out of range; enter X = easting (100000–900000 m) and Y = northing")
    try:
        lon, lat = Transformer.from_crs(crs, "EPSG:4326", always_xy=True).transform(x, y)
    except (CRSError, ProjError) as error:
        raise ValueError(f"Coordinates cannot be converted from {crs}: {error}")
    if not (math.isfinite(lon) and math.isfinite(lat)):
        raise ValueError(f"Coordinates cannot be converted from {crs}")
    return lon, lat


def tree_position(plot, x_m, y_m):
    """Plot-local metres to WGS84. x follows the bearing; y is 90° counter-clockwise from x."""
    lon, lat, _ = _geod.fwd(plot.longitude, plot.latitude, plot.bearing_deg, x_m)
    lon, lat, _ = _geod.fwd(lon, lat, (plot.bearing_deg - 90) % 360, y_m)
    return round(lon, 9), round(lat, 9)


def resolve_dbh(dbh, circumference):
    if circumference is None:
        return dbh
    # Konstanta DBH mengikuti persamaan yang dipakai pada skripsi Nyamplung.
    derived = circumference / 3.14
    if dbh is not None and abs(derived - dbh) > 1:
        raise ValueError(f"DBH {dbh:g} cm does not match circumference {circumference:g} cm (DBH = K/3.14 = {derived:g} cm)")
    return dbh if dbh is not None else derived


def check_protocol(plot, x_m, y_m, dbh, missing_reason, large_enabled=None):
    design = {**PLOT_DESIGN, **(plot.design or {})}
    large = plot.large_plot_enabled if large_enabled is None else large_enabled
    length = design["large_length_m"] if large else design["small_length_m"]
    if y_m > design["width_m"]:
        raise ValueError(f"y = {y_m:g} m is outside the {design['width_m']:g} m plot width")
    if x_m > length:
        raise ValueError(f"x = {x_m:g} m is outside the {design['width_m']:g} × {length:g} m plot" + ("" if large else "; enable the 20 × 50 m plot to record large trees beyond 20 m"))
    if dbh is None:
        if len(missing_reason.strip()) < 3:
            raise ValueError("Record DBH or circumference, or explain why the diameter is missing")
        return
    if dbh < design["small_min_dbh_cm"]:
        raise ValueError(f"The protocol records trees with DBH ≥ {design['small_min_dbh_cm']:g} cm (circumference ≥ {design['small_min_dbh_cm'] * 3.14:.0f} cm)")
    if x_m > design["small_length_m"] and dbh < design["large_min_dbh_cm"]:
        raise ValueError(f"Beyond the {design['width_m']:g} × {design['small_length_m']:g} m plot only trees with DBH ≥ {design['large_min_dbh_cm']:g} cm are recorded")


def measurement_method(dbh, circumference, height_method):
    diameter = "circumference_tape" if circumference is not None and dbh is None else "diameter_tape"
    return f"{diameter}+{height_method}"


def expansion_factor(plot, dbh):
    design = {**PLOT_DESIGN, **(plot.design or {})}
    if plot.large_plot_enabled and dbh >= design["large_min_dbh_cm"]:
        return 10000 / (design["width_m"] * design["large_length_m"])
    return 10000 / (design["width_m"] * design["small_length_m"])


def soc_stock(sample):
    values = (sample.bulk_density_g_cm3, sample.organic_carbon_pct, sample.depth_top_cm, sample.depth_bottom_cm)
    if any(value is None for value in values):
        return None
    # g cm⁻³ × cm × % = Mg C ha⁻¹
    return round(sample.bulk_density_g_cm3 * (sample.depth_bottom_cm - sample.depth_top_cm) * sample.organic_carbon_pct, 3)


def get_plot(db, user, plot_id, lock=False):
    query = select(SamplePlot).where(SamplePlot.id == plot_id)
    plot = db.scalar(query.with_for_update() if lock else query)
    if not plot:
        raise HTTPException(404, "Sample plot not found")
    ensure_site_access(db, user, plot.site_id)
    return plot


def next_row(db, model, plot_id):
    return (db.scalar(select(func.max(model.row_no)).where(model.plot_id == plot_id)) or 0) + 1


def observation_date(plot, survey, value):
    chosen = value.isoformat() if value else plot.measured_on or survey.acquired_at
    if not chosen:
        raise ValueError("Set the plot's measurement date (or the survey date) before recording trees")
    return chosen


def plot_warnings(db, plot):
    warnings = []
    if plot.longitude is None or plot.latitude is None:
        return ["Plot GPS coordinate is incomplete; trees cannot be placed on the map until longitude and latitude are entered."]
    site = db.get(Site, plot.site_id)
    if site and site.longitude is not None and site.latitude is not None:
        _, _, distance = _geod.inv(site.longitude, site.latitude, plot.longitude, plot.latitude)
        if math.isfinite(distance) and distance > 50_000:
            warnings.append(f"Plot is {distance / 1000:.0f} km from the site centre. Check the coordinate system (UTM zone) and X/Y order.")
    return warnings


# ---------------------------------------------------------------- views

def tree_row_view(plot, record, tree, observation):
    """Serialize one tally row without assuming plot-local offsets are present.

    PlotTreeRecord.x_m/y_m were made nullable for imports that only contain
    individual GPS or a shared plot coordinate. Comparing a nullable x_m with
    the subplot boundary previously raised TypeError and returned HTTP 500 from
    GET /fieldwork/surveys/{survey_id}.
    """
    dbh = observation.dbh_cm if observation else None
    design = {**PLOT_DESIGN, **(plot.design or {})}
    subplot = (
        "large" if record.x_m > design["small_length_m"] else "small"
    ) if record.x_m is not None else None
    return {
        **serialize(record),
        "tree": {
            "id": tree.id,
            "tag": tree.tag,
            "species": tree.species,
            "longitude": tree.longitude,
            "latitude": tree.latitude,
            "archived": tree.archived,
        },
        "observation": serialize(observation) if observation else None,
        "basal_area_m2": round(math.pi * (dbh / 200) ** 2, 5) if dbh else None,
        "expansion_factor": round(expansion_factor(plot, dbh), 3) if dbh else None,
        "subplot": subplot,
    }


def sample_view(sample):
    return {**serialize(sample), "soc_stock_mg_ha": soc_stock(sample), "lab_complete": sample.bulk_density_g_cm3 is not None and sample.organic_carbon_pct is not None}


def plot_rows(db, user, plot):
    records = list(db.scalars(select(PlotTreeRecord).where(PlotTreeRecord.plot_id == plot.id).order_by(PlotTreeRecord.row_no)))
    trees = {tree.id: tree for tree in db.scalars(select(Tree).where(Tree.id.in_([r.tree_id for r in records])))} if records else {}
    observations = latest_observations(db, list(trees), plot.survey_id, user.role == "viewer")
    # Abaikan referensi pohon yatim dari data lama yang tidak lagi memiliki
    # record trees. Satu referensi usang tidak boleh menggagalkan seluruh halaman.
    return [
        tree_row_view(plot, record, trees[record.tree_id], observations.get(record.tree_id))
        for record in records
        if record.tree_id in trees
    ]


def plot_samples(db, plot):
    return [sample_view(s) for s in db.scalars(select(SoilSample).where(SoilSample.plot_id == plot.id).order_by(SoilSample.row_no))]


def summarize(plot, rows, samples):
    active = [row for row in rows if not row["removed_at"]]
    measured = [row for row in active if row["observation"] and row["observation"]["dbh_cm"]]
    stems = sum(row["expansion_factor"] for row in measured)
    basal = sum(row["expansion_factor"] * row["basal_area_m2"] for row in measured)
    design = {**PLOT_DESIGN, **(plot.design or {})}
    heights = [row["observation"]["height_m"] for row in measured if row["observation"]["height_m"]]
    statuses = {}
    for row in active:
        key = row["observation"]["status"] if row["observation"] else "missing"
        statuses[key] = statuses.get(key, 0) + 1
    live_samples = [s for s in samples if not s["removed_at"]]
    stocks = [s["soc_stock_mg_ha"] for s in live_samples if s["soc_stock_mg_ha"] is not None]
    return {
        "trees": len(active), "measured_trees": len(measured), "missing_dbh": len(active) - len(measured),
        "trees_20_30": sum(1 for row in measured if row["observation"]["dbh_cm"] < design["large_min_dbh_cm"]),
        "trees_30_plus": sum(1 for row in measured if row["observation"]["dbh_cm"] >= design["large_min_dbh_cm"]),
        "stems_per_ha": round(stems, 1), "basal_area_m2_ha": round(basal, 3),
        "mean_height_m": round(sum(heights) / len(heights), 2) if heights else None,
        "species": len({row["tree"]["species"] for row in active if row["tree"]["species"] != UNIDENTIFIED}),
        "review": statuses,
        "soil_samples": len(live_samples), "lab_pending": sum(1 for s in live_samples if not s["lab_complete"]),
        "soc_samples_with_stock": len(stocks), "mean_soc_stock_mg_ha": round(sum(stocks) / len(stocks), 2) if stocks else None,
        "sampled_area_m2": design["width_m"] * (design["large_length_m"] if plot.large_plot_enabled else design["small_length_m"]),
    }


def plot_view(db, user, plot, detail=False):
    rows, samples = plot_rows(db, user, plot), plot_samples(db, plot)
    output = {**serialize(plot), "summary": summarize(plot, rows, samples), "warnings": plot_warnings(db, plot)}
    if detail:
        output.update(trees=rows, soil_samples=samples)
    return output


# ---------------------------------------------------------------- protocol & plots

@router.get("/template")
def template(user: User = Depends(current_user)):
    return TNTP_TEMPLATE


@router.get("/surveys/{survey_id}")
def survey_fieldwork(survey_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    survey = get_survey(db, user, survey_id)
    protocol = db.get(SurveyProtocol, survey.id)
    plots = db.scalars(select(SamplePlot).where(SamplePlot.survey_id == survey.id).order_by(SamplePlot.planned_day.is_(None), SamplePlot.planned_day, SamplePlot.code))
    return {"survey_id": survey.id, "protocol": serialize(protocol) if protocol else None, "plots": [plot_view(db, user, plot) for plot in plots]}


def save_protocol(db, user, survey, values, template_key=None):
    protocol = db.scalar(select(SurveyProtocol).where(SurveyProtocol.survey_id == survey.id).with_for_update())
    before = serialize(protocol) if protocol else None
    if protocol is None:
        protocol = SurveyProtocol(survey_id=survey.id, site_id=survey.site_id, updated_by=user.id, template_key=template_key or "", **values)
        db.add(protocol)
    else:
        for key, value in values.items():
            setattr(protocol, key, value)
        protocol.revision += 1
        protocol.updated_by, protocol.updated_at = user.id, now()
    db.flush()
    audit(db, user, survey.site_id, "protocol.saved", before=before, after=serialize(protocol))
    return protocol


@router.put("/surveys/{survey_id}/protocol")
def put_protocol(survey_id: str, data: ProtocolInput, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    survey = get_survey(db, user, survey_id)
    existing = db.get(SurveyProtocol, survey.id)
    if existing:
        if data.revision is None:
            raise HTTPException(409, "This protocol already exists. Reload it and retry with its revision.")
        check_revision(existing, data.revision)
    values = data.model_dump(mode="json", exclude={"revision"})
    values["period_start"], values["period_end"] = values["period_start"] or "", values["period_end"] or ""
    protocol = save_protocol(db, user, survey, values)
    db.commit()
    return serialize(protocol)


@router.post("/surveys/{survey_id}/apply-template")
def apply_template(survey_id: str, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    """Create the TNTP protocol record and its planned plots. Existing plots and protocol values are kept."""
    survey = get_survey(db, user, survey_id)
    if not db.get(SurveyProtocol, survey.id):
        save_protocol(db, user, survey, {"name": TNTP_TEMPLATE["name"], "period_start": TNTP_TEMPLATE["period_start"], "period_end": TNTP_TEMPLATE["period_end"], "team": TNTP_TEMPLATE["team"], "schedule": TNTP_TEMPLATE["schedule"], "equipment": {}}, TNTP_TEMPLATE["key"])
    existing = set(db.scalars(select(SamplePlot.code).where(SamplePlot.survey_id == survey.id)))
    created = []
    for spec in TNTP_TEMPLATE["plots"]:
        if spec["code"] in existing:
            continue
        plot = SamplePlot(site_id=survey.site_id, survey_id=survey.id, coordinate_crs=TNTP_TEMPLATE["coordinate_crs"], created_by=user.id, design=dict(PLOT_DESIGN), **spec)
        db.add(plot)
        db.flush()
        audit(db, user, survey.site_id, "plot.created", after=serialize(plot), reason=f"Template {TNTP_TEMPLATE['key']}")
        created.append(plot.code)
    db.commit()
    return {"created_plots": created, **survey_fieldwork(survey.id, user, db)}


def apply_coordinates(plot, values):
    crs = values.get("coordinate_crs", plot.coordinate_crs)
    x = values.get("coordinate_x", plot.coordinate_x)
    y = values.get("coordinate_y", plot.coordinate_y)
    if (x is None) != (y is None):
        raise HTTPException(422, "Enter both X and Y coordinates, or leave both empty")
    if x is None:
        plot.longitude = plot.latitude = None
    else:
        try:
            plot.longitude, plot.latitude = to_wgs84(crs, x, y)
        except ValueError as error:
            raise unprocessable(error)


@router.post("/plots", status_code=201)
def add_plot(data: PlotInput, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    survey = get_survey(db, user, data.survey_id)
    if db.scalar(select(SamplePlot.id).where(SamplePlot.survey_id == survey.id, SamplePlot.code == data.code)):
        raise HTTPException(409, f"Plot {data.code} already exists in this survey")
    values = data.model_dump(mode="json", exclude_none=True, exclude={"survey_id"})
    values["measured_on"] = values.get("measured_on") or ""
    values.setdefault("coordinate_crs", "EPSG:4326")
    values.setdefault("bearing_deg", 90.0)
    values["name"] = values.get("name") or data.code
    plot = SamplePlot(site_id=survey.site_id, survey_id=survey.id, created_by=user.id, design=dict(PLOT_DESIGN), **values)
    apply_coordinates(plot, {})
    db.add(plot)
    db.flush()
    audit(db, user, plot.site_id, "plot.created", after=serialize(plot))
    db.commit()
    return plot_view(db, user, plot, detail=True)


@router.get("/plots/{plot_id}")
def plot_detail(plot_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return plot_view(db, user, get_plot(db, user, plot_id), detail=True)


def active_records(db, plot_id):
    return list(db.scalars(select(PlotTreeRecord).where(PlotTreeRecord.plot_id == plot_id, PlotTreeRecord.removed_at.is_(None))))


def move_tree(db, user, plot, record, tree, reason):
    longitude, latitude = tree_position(plot, record.x_m, record.y_m)
    geometry_revision(db, tree, plot.survey_id, user, reason, {"longitude": longitude, "latitude": latitude})
    if record.created_tree and (tree.longitude, tree.latitude) != (longitude, latitude):
        before = serialize(tree)
        tree.longitude, tree.latitude = longitude, latitude
        tree.revision += 1
        audit(db, user, tree.site_id, "tree.corrected", before=before, after={**serialize(tree), "changed_fields": {"longitude": longitude, "latitude": latitude}, "survey_id": plot.survey_id}, reason=reason, tree_id=tree.id)


@router.patch("/plots/{plot_id}")
def edit_plot(plot_id: str, data: PlotPatch, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    plot = get_plot(db, user, plot_id, lock=True)
    check_revision(plot, data.revision)
    values = data.model_dump(mode="json", exclude_unset=True, exclude={"revision", "reason"})
    if not values:
        raise HTTPException(422, "No changes supplied")
    if any(values.get(key) is None for key in values if key not in {"planned_day", "coordinate_x", "coordinate_y", "position_accuracy_m", "measured_on"}):
        raise HTTPException(422, "Required plot fields cannot be null")
    if "code" in values and values["code"] != plot.code and db.scalar(select(SamplePlot.id).where(SamplePlot.survey_id == plot.survey_id, SamplePlot.code == values["code"])):
        raise HTTPException(409, f"Plot {values['code']} already exists in this survey")
    records = active_records(db, plot.id)
    if values.get("large_plot_enabled") is False and any(record.x_m > (plot.design or PLOT_DESIGN)["small_length_m"] for record in records):
        raise HTTPException(409, "Trees are recorded beyond 20 m. Correct or remove them before disabling the 20 × 50 m plot.")
    if records and any(key in values for key in ("coordinate_crs", "coordinate_x", "coordinate_y")) and values.get("coordinate_x", plot.coordinate_x) is None:
        raise HTTPException(409, "Trees are positioned from this plot's coordinate; it cannot be cleared")
    before = serialize(plot)
    values["measured_on"] = values.get("measured_on", plot.measured_on) or ""
    for key, value in values.items():
        setattr(plot, key, value)
    if any(key in values for key in ("coordinate_crs", "coordinate_x", "coordinate_y")):
        apply_coordinates(plot, values)
    plot.revision += 1
    if records and (plot.longitude, plot.latitude, plot.bearing_deg) != (before["longitude"], before["latitude"], before["bearing_deg"]):
        trees = {tree.id: tree for tree in db.scalars(select(Tree).where(Tree.id.in_([r.tree_id for r in records])).with_for_update())}
        for record in records:
            move_tree(db, user, plot, record, trees[record.tree_id], f"Plot {plot.code} origin corrected: {data.reason}")
    audit(db, user, plot.site_id, "plot.corrected", before=before, after=serialize(plot), reason=data.reason)
    db.commit()
    return plot_view(db, user, plot, detail=True)


@router.delete("/plots/{plot_id}")
def delete_plot(plot_id: str, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    plot = get_plot(db, user, plot_id, lock=True)
    if db.scalar(select(PlotTreeRecord.id).where(PlotTreeRecord.plot_id == plot.id)) or db.scalar(select(SoilSample.id).where(SoilSample.plot_id == plot.id)):
        raise HTTPException(409, "This plot has tally records. Mark it as skipped instead of deleting it.")
    audit(db, user, plot.site_id, "plot.deleted", before=serialize(plot))
    db.delete(plot)
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- AGB tally

def prepare_tree_row(db, plot, survey, data: TreeRowInput, reserved_tags, row_no):
    """Validate one tally row against the protocol. Returns the values to store; raises ValueError."""
    if plot.longitude is None:
        raise ValueError("Enter the plot's GPS coordinate before recording trees")
    dbh = resolve_dbh(data.dbh_cm, data.circumference_cm)
    check_protocol(plot, data.x_m, data.y_m, dbh, data.missing_reason)
    height_method = "not_measured" if data.height_m is None else data.height_method
    if data.height_m is not None and height_method == "not_measured":
        raise ValueError("Choose how the height was measured")
    tag, existing = data.tag, None
    if tag:
        if tag in reserved_tags:
            raise ValueError(f"Tag {tag} appears twice")
        existing = db.scalar(select(Tree).where(Tree.site_id == plot.site_id, Tree.tag == tag))
        if existing:
            if existing.archived:
                raise ValueError(f"Tree {tag} is archived; restore it before remeasuring")
            linked = db.scalar(select(PlotTreeRecord.id).join(SamplePlot, SamplePlot.id == PlotTreeRecord.plot_id).where(PlotTreeRecord.tree_id == existing.id, SamplePlot.survey_id == survey.id, PlotTreeRecord.removed_at.is_(None)))
            if linked or latest_observations(db, [existing.id], survey.id):
                raise ValueError(f"Tree {tag} already has a measurement in this survey")
    else:
        tag = f"{plot.code}-{row_no:03d}"
        suffix = 2
        while tag in reserved_tags or db.scalar(select(Tree.id).where(Tree.site_id == plot.site_id, Tree.tag == tag)):
            tag = f"{plot.code}-{row_no:03d}-{suffix}"
            suffix += 1
    reserved_tags.add(tag)
    return {"tag": tag, "existing": existing, "species": data.species or (existing.species if existing else UNIDENTIFIED), "dbh": dbh, "height_method": height_method,
            "observed_at": observation_date(plot, survey, data.observed_at), "method": measurement_method(data.dbh_cm, data.circumference_cm, height_method)}


def create_tree_row(db, user, plot, data: TreeRowInput, prepared, row_no, reason):
    longitude, latitude = tree_position(plot, data.x_m, data.y_m)
    tree = prepared["existing"]
    if tree is None:
        tree = Tree(site_id=plot.site_id, tag=prepared["tag"], plot=plot.code, species=prepared["species"], longitude=longitude, latitude=latitude, location_source="plot_offset", position_accuracy_m=plot.position_accuracy_m, notes="", created_by=user.id)
        db.add(tree)
        db.flush()
        audit(db, user, plot.site_id, "tree.created", after=serialize(tree), reason=reason, tree_id=tree.id)
    geometry_revision(db, tree, plot.survey_id, user, reason, {"longitude": longitude, "latitude": latitude})
    observation = Observation(tree_id=tree.id, survey_id=plot.survey_id, observed_at=prepared["observed_at"], dbh_cm=prepared["dbh"], height_m=data.height_m, condition=data.condition, notes=data.notes, measurement_method=prepared["method"], missing_reason=data.missing_reason, observer_id=user.id)
    db.add(observation)
    record = PlotTreeRecord(plot_id=plot.id, tree_id=tree.id, created_tree=prepared["existing"] is None, row_no=row_no, x_m=data.x_m, y_m=data.y_m, circumference_cm=data.circumference_cm, height_method=prepared["height_method"], created_by=user.id)
    db.add(record)
    db.flush()
    audit(db, user, plot.site_id, "plot_tree.recorded", after={**serialize(record), "observation_id": observation.id}, reason=reason, tree_id=tree.id)
    return record


@router.post("/plots/{plot_id}/trees", status_code=201)
def add_tree_row(plot_id: str, data: TreeRowInput, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    plot = get_plot(db, user, plot_id, lock=True)
    survey = db.get(Survey, plot.survey_id)
    row_no = next_row(db, PlotTreeRecord, plot.id)
    try:
        prepared = prepare_tree_row(db, plot, survey, data, set(), row_no)
    except ValueError as error:
        raise unprocessable(error)
    record = create_tree_row(db, user, plot, data, prepared, row_no, f"AGB tally {plot.code} row {row_no}")
    if plot.status == "planned":
        plot.status = "in_progress"
    db.commit()
    return next(row for row in plot_rows(db, user, plot) if row["id"] == record.id)


@router.patch("/plot-trees/{record_id}")
def edit_tree_row(record_id: str, data: TreeRowPatch, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    record = db.scalar(select(PlotTreeRecord).where(PlotTreeRecord.id == record_id).with_for_update())
    if not record:
        raise HTTPException(404, "Tally row not found")
    plot = get_plot(db, user, record.plot_id)
    check_revision(record, data.revision)
    if record.removed_at:
        raise HTTPException(409, "This tally row was removed")
    changes = data.model_dump(mode="json", exclude_unset=True, exclude={"revision", "reason"})
    if not changes:
        raise HTTPException(422, "No changes supplied")
    if any(changes[key] is None for key in changes if key not in {"dbh_cm", "circumference_cm", "height_m", "observed_at"}):
        raise HTTPException(422, "Only DBH, circumference and height may be cleared")
    tree = db.scalar(select(Tree).where(Tree.id == record.tree_id).with_for_update())
    current = latest_observations(db, [tree.id], plot.survey_id).get(tree.id)
    if current and user.role == "surveyor" and (current.observer_id != user.id or current.status == "approved"):
        raise HTTPException(403, "Surveyors may correct their own unapproved observations; approved records require a researcher")
    x_m, y_m = changes.get("x_m", record.x_m), changes.get("y_m", record.y_m)
    circumference = changes.get("circumference_cm", record.circumference_cm)
    if "circumference_cm" in changes and "dbh_cm" not in changes:
        dbh_input = None
    else:
        dbh_input = changes.get("dbh_cm", current.dbh_cm if current else None)
    missing_reason = changes.get("missing_reason", current.missing_reason if current else "") or ""
    height = changes.get("height_m", current.height_m if current else None)
    height_method = "not_measured" if height is None else changes.get("height_method", record.height_method)
    try:
        dbh = resolve_dbh(dbh_input, circumference)
        check_protocol(plot, x_m, y_m, dbh, missing_reason)
        if height is not None and height_method == "not_measured":
            raise ValueError("Choose how the height was measured")
    except ValueError as error:
        raise unprocessable(error)
    reason = f"AGB tally {plot.code} row {record.row_no}: {data.reason}"
    tree_changes = {key: changes[key] for key in ("tag", "species") if key in changes and changes[key] != getattr(tree, key)}
    if "species" in tree_changes and not tree_changes["species"]:
        tree_changes["species"] = UNIDENTIFIED
    if "tag" in tree_changes and db.scalar(select(Tree.id).where(Tree.site_id == tree.site_id, Tree.tag == tree_changes["tag"], Tree.id != tree.id)):
        raise HTTPException(409, "This tree tag already exists at the site")
    before_record = serialize(record)
    record.x_m, record.y_m, record.circumference_cm, record.height_method = x_m, y_m, circumference, height_method
    if tree_changes:
        before = serialize(tree)
        for key, value in tree_changes.items():
            setattr(tree, key, value)
        tree.revision += 1
        audit(db, user, tree.site_id, "tree.corrected", before=before, after={**serialize(tree), "changed_fields": tree_changes}, reason=reason, tree_id=tree.id)
    if (x_m, y_m) != (before_record["x_m"], before_record["y_m"]):
        move_tree(db, user, plot, record, tree, reason)
    survey = db.get(Survey, plot.survey_id)
    observed = {"dbh_cm": dbh, "height_m": height, "condition": changes.get("condition", current.condition if current else "alive"), "notes": changes.get("notes", current.notes if current else "") or "",
                "missing_reason": missing_reason, "measurement_method": measurement_method(dbh_input, circumference, height_method)}
    try:
        observed["observed_at"] = changes.get("observed_at") or (current.observed_at if current else observation_date(plot, survey, None))
    except ValueError as error:
        raise unprocessable(error)
    if current is None:
        db.add(Observation(tree_id=tree.id, survey_id=plot.survey_id, observer_id=user.id, **observed))
    elif any(observed[key] != getattr(current, key) for key in observed):
        values = serialize(current, {"id", "created_at", "revision", "supersedes_id", "observer_id", "status", "reviewed_by", "reviewed_at"})
        values.update(observed)
        successor = Observation(**values, revision=current.revision + 1, supersedes_id=current.id, observer_id=user.id, status="draft")
        db.add(successor)
        db.flush()
        audit(db, user, tree.site_id, "observation.corrected", before=serialize(current), after=serialize(successor), reason=reason, tree_id=tree.id)
    record.revision += 1
    audit(db, user, plot.site_id, "plot_tree.corrected", before=before_record, after=serialize(record), reason=data.reason, tree_id=tree.id)
    db.commit()
    return next(row for row in plot_rows(db, user, plot) if row["id"] == record.id)


@router.post("/plot-trees/{record_id}/remove")
def remove_tree_row(record_id: str, data: RemovalInput, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    record = db.scalar(select(PlotTreeRecord).where(PlotTreeRecord.id == record_id).with_for_update())
    if not record:
        raise HTTPException(404, "Tally row not found")
    plot = get_plot(db, user, record.plot_id)
    check_revision(record, data.revision)
    if record.removed_at:
        raise HTTPException(409, "This tally row was already removed")
    if not record.created_tree:
        raise HTTPException(409, "This row remeasured an existing tree. Correct its observation from the tree panel instead of removing it.")
    tree = db.scalar(select(Tree).where(Tree.id == record.tree_id).with_for_update())
    if db.scalar(select(Observation.id).where(Observation.tree_id == tree.id, Observation.survey_id != plot.survey_id)):
        raise HTTPException(409, "This tree has measurements from other surveys; correct it from the tree panel instead")
    before = serialize(record)
    record.removed_at, record.removed_reason = now(), data.reason
    record.revision += 1
    tree_before = serialize(tree)
    tree.archived = True
    tree.revision += 1
    audit(db, user, tree.site_id, "tree.corrected", before=tree_before, after={**serialize(tree), "changed_fields": {"archived": True}}, reason=f"Tally row removed: {data.reason}", tree_id=tree.id)
    audit(db, user, plot.site_id, "plot_tree.removed", before=before, after=serialize(record), reason=data.reason, tree_id=tree.id)
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- SOC tally

def prepare_sample(db, plot, data: SoilSampleInput, reserved_codes, row_no):
    code = data.sample_code or f"{plot.code}-S{row_no:02d}"
    if code in reserved_codes or db.scalar(select(SoilSample.id).where(SoilSample.plot_id == plot.id, SoilSample.sample_code == code)):
        raise ValueError(f"Sample code {code} is already used in this plot")
    reserved_codes.add(code)
    values = data.model_dump(mode="json")
    values.update(sample_code=code, soil_type=data.soil_type or plot.soil_type, collected_on=values["collected_on"] or plot.measured_on or "")
    return values


def create_sample(db, user, plot, values, row_no, reason):
    sample = SoilSample(plot_id=plot.id, row_no=row_no, created_by=user.id, **values)
    db.add(sample)
    db.flush()
    audit(db, user, plot.site_id, "soil_sample.recorded", after=serialize(sample), reason=reason)
    return sample


@router.post("/plots/{plot_id}/soil-samples", status_code=201)
def add_sample(plot_id: str, data: SoilSampleInput, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    plot = get_plot(db, user, plot_id, lock=True)
    row_no = next_row(db, SoilSample, plot.id)
    try:
        values = prepare_sample(db, plot, data, set(), row_no)
    except ValueError as error:
        raise unprocessable(error)
    sample = create_sample(db, user, plot, values, row_no, f"SOC tally {plot.code} row {row_no}")
    if plot.status == "planned":
        plot.status = "in_progress"
    db.commit()
    return sample_view(sample)


@router.patch("/soil-samples/{sample_id}")
def edit_sample(sample_id: str, data: SoilSamplePatch, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    sample = db.scalar(select(SoilSample).where(SoilSample.id == sample_id).with_for_update())
    if not sample:
        raise HTTPException(404, "Soil sample not found")
    plot = get_plot(db, user, sample.plot_id)
    check_revision(sample, data.revision)
    if sample.removed_at:
        raise HTTPException(409, "This soil sample was removed")
    changes = data.model_dump(mode="json", exclude_unset=True, exclude={"revision", "reason"})
    if not changes:
        raise HTTPException(422, "No changes supplied")
    if "sample_code" in changes and changes["sample_code"] != sample.sample_code and db.scalar(select(SoilSample.id).where(SoilSample.plot_id == plot.id, SoilSample.sample_code == changes["sample_code"])):
        raise HTTPException(409, "This sample code is already used in this plot")
    merged = {**serialize(sample, {"id", "plot_id", "row_no", "removed_at", "removed_reason", "revision", "created_by", "created_at"}), **changes}
    for key in ("sample_code", "soil_type", "photo_code", "collected_by", "notes"):
        if merged[key] is None:
            raise HTTPException(422, f"{key} cannot be null")
    try:
        SoilSampleInput(**merged)
    except ValidationError as error:
        raise unprocessable(error)
    before = serialize(sample)
    for key, value in changes.items():
        setattr(sample, key, value if key != "collected_on" else value or "")
    sample.revision += 1
    audit(db, user, plot.site_id, "soil_sample.corrected", before=before, after=serialize(sample), reason=data.reason)
    db.commit()
    return sample_view(sample)


@router.post("/soil-samples/{sample_id}/remove")
def remove_sample(sample_id: str, data: RemovalInput, user: User = Depends(require_editor), db: Session = Depends(get_db)):
    sample = db.scalar(select(SoilSample).where(SoilSample.id == sample_id).with_for_update())
    if not sample:
        raise HTTPException(404, "Soil sample not found")
    plot = get_plot(db, user, sample.plot_id)
    check_revision(sample, data.revision)
    if sample.removed_at:
        raise HTTPException(409, "This soil sample was already removed")
    before = serialize(sample)
    sample.removed_at, sample.removed_reason = now(), data.reason
    sample.revision += 1
    audit(db, user, plot.site_id, "soil_sample.removed", before=before, after=serialize(sample), reason=data.reason)
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- CSV import & export

TREE_ALIASES = {"no": None, "nomor": None, "nama_jenis": "species", "jenis": "species", "spesies": "species", "dbh": "dbh_cm", "diameter": "dbh_cm", "diameter_cm": "dbh_cm",
                "keliling": "circumference_cm", "keliling_cm": "circumference_cm", "k": "circumference_cm", "k_cm": "circumference_cm", "x": "x_m", "y": "y_m",
                "tinggi": "height_m", "tinggi_m": "height_m", "metode_tinggi": "height_method", "kondisi": "condition", "catatan": "notes", "keterangan": "notes",
                "tanggal": "observed_at", "alasan_data_kosong": "missing_reason"}
SAMPLE_ALIASES = {"no": None, "nomor": None, "kode_sampel": "sample_code", "kode_foto": "photo_code", "jenis_tanah": "soil_type", "kedalaman_atas": "depth_top_cm",
                  "kedalaman_atas_cm": "depth_top_cm", "kedalaman_bawah": "depth_bottom_cm", "kedalaman_bawah_cm": "depth_bottom_cm", "nilai_bd": "bulk_density_g_cm3",
                  "bd": "bulk_density_g_cm3", "nilai_oc": "organic_carbon_pct", "oc": "organic_carbon_pct", "c_organik": "organic_carbon_pct", "pasir": "sand_pct",
                  "debu": "silt_pct", "liat": "clay_pct", "kadar_abu": "ash_content_pct", "ash_content": "ash_content_pct", "tanggal": "collected_on",
                  "pengambil": "collected_by", "catatan": "notes", "keterangan": "notes"}
VALUE_ALIASES = {"condition": {"hidup": "alive", "rusak": "damaged", "mati": "dead", "tidak_teramati": "not_observed"},
                 "height_method": {"rangefinder": "range_finder", "klinometer": "clinometer", "taksiran": "estimated", "tidak_diukur": "not_measured"},
                 "soil_type": {"gambut": "peat", "tanah_mineral": "mineral"}}
DECIMAL_COMMA = re.compile(r"^-?\d+,\d+$")


def header_key(value):
    return re.sub(r"[^a-z0-9]+", "_", (value or "").strip().lower()).strip("_")


def read_tally_csv(content, aliases, fields):
    if not content or len(content) > 5 * 1024 * 1024:
        raise HTTPException(413, "Tally sheets must be between 1 byte and 5 MB")
    try:
        source = content.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise HTTPException(422, "Save the tally sheet as UTF-8 CSV")
    first = source.split("\n", 1)[0]
    delimiter = max((";", ",", "\t"), key=first.count)
    reader = csv.reader(io.StringIO(source), delimiter=delimiter)
    header = next(reader, None)
    if not header:
        raise HTTPException(422, "The CSV is empty")
    columns = []
    for raw in header:
        key = header_key(raw)
        key = aliases.get(key, key)
        if key is not None and key not in fields:
            raise HTTPException(422, f"Unrecognized column: {raw}")
        columns.append(key)
    rows = []
    for line, values in enumerate(reader, start=2):
        if not any(value.strip() for value in values):
            continue
        row = {}
        for key, value in zip(columns, values):
            value = value.strip()
            if key is None or value == "":
                continue
            if DECIMAL_COMMA.match(value):
                value = value.replace(",", ".")
            if key in VALUE_ALIASES:
                value = VALUE_ALIASES[key].get(header_key(value), header_key(value))
            row[key] = value
        rows.append((line, row))
    if not rows or len(rows) > 2000:
        raise HTTPException(422, "Import between 1 and 2,000 rows per tally sheet")
    return rows


@router.post("/plots/{plot_id}/trees/import")
async def import_tree_rows(plot_id: str, file: UploadFile = File(...), dry_run: bool = Query(True), user: User = Depends(require_editor), db: Session = Depends(get_db)):
    content = await file.read(5 * 1024 * 1024 + 1)
    plot = get_plot(db, user, plot_id, lock=not dry_run)
    survey = db.get(Survey, plot.survey_id)
    rows = read_tally_csv(content, TREE_ALIASES, set(TreeRowInput.model_fields))
    first_row = next_row(db, PlotTreeRecord, plot.id)
    staged, errors, tags = [], [], set()
    for offset, (line, raw) in enumerate(rows):
        try:
            data = TreeRowInput(**raw)
            prepared = prepare_tree_row(db, plot, survey, data, tags, first_row + offset)
            staged.append((data, prepared))
        except (ValidationError, ValueError) as error:
            errors.append({"row": line, "message": unprocessable(error).detail})
    preview = [{"tag": p["tag"], "species": p["species"], "x_m": d.x_m, "y_m": d.y_m, "dbh_cm": p["dbh"], "circumference_cm": d.circumference_cm, "height_m": d.height_m, "remeasured": p["existing"] is not None} for d, p in staged]
    if dry_run or errors:
        if not dry_run:
            raise HTTPException(422, {"message": "Resolve every row error before saving the tally sheet", "errors": errors})
        return {"committed": False, "valid_rows": len(staged), "errors": errors, "preview": preview}
    for offset, (data, prepared) in enumerate(staged):
        create_tree_row(db, user, plot, data, prepared, first_row + offset, f"AGB tally import {plot.code}: {file.filename or 'tally.csv'}")
    if plot.status == "planned":
        plot.status = "in_progress"
    db.commit()
    return {"committed": True, "valid_rows": len(staged), "errors": [], "preview": preview}


@router.post("/plots/{plot_id}/soil-samples/import")
async def import_samples(plot_id: str, file: UploadFile = File(...), dry_run: bool = Query(True), user: User = Depends(require_editor), db: Session = Depends(get_db)):
    content = await file.read(5 * 1024 * 1024 + 1)
    plot = get_plot(db, user, plot_id, lock=not dry_run)
    rows = read_tally_csv(content, SAMPLE_ALIASES, set(SoilSampleInput.model_fields))
    first_row = next_row(db, SoilSample, plot.id)
    staged, errors, codes = [], [], set()
    for offset, (line, raw) in enumerate(rows):
        try:
            staged.append(prepare_sample(db, plot, SoilSampleInput(**raw), codes, first_row + offset))
        except (ValidationError, ValueError) as error:
            errors.append({"row": line, "message": unprocessable(error).detail})
    if dry_run or errors:
        if not dry_run:
            raise HTTPException(422, {"message": "Resolve every row error before saving the tally sheet", "errors": errors})
        return {"committed": False, "valid_rows": len(staged), "errors": errors, "preview": staged}
    for offset, values in enumerate(staged):
        create_sample(db, user, plot, values, first_row + offset, f"SOC tally import {plot.code}: {file.filename or 'tally.csv'}")
    if plot.status == "planned":
        plot.status = "in_progress"
    db.commit()
    return {"committed": True, "valid_rows": len(staged), "errors": [], "preview": staged}


@router.get("/export")
def export_tally(survey_id: str, sheet: str = Query(pattern="^(agb|soc|plots)$"), plot_id: str | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    survey = get_survey(db, user, survey_id)
    query = select(SamplePlot).where(SamplePlot.survey_id == survey.id)
    if plot_id:
        query = query.where(SamplePlot.id == plot_id)
    plots = list(db.scalars(query.order_by(SamplePlot.code)))
    records = []
    for plot in plots:
        base = {"plot": plot.code, "plot_name": plot.name}
        if sheet == "plots":
            summary = plot_view(db, user, plot)["summary"]
            records.append({**base, "status": plot.status, "planned_day": plot.planned_day, "measured_on": plot.measured_on, "coordinate_crs": plot.coordinate_crs, "coordinate_x": plot.coordinate_x, "coordinate_y": plot.coordinate_y,
                            "longitude": plot.longitude, "latitude": plot.latitude, "bearing_deg": plot.bearing_deg, "large_plot_enabled": plot.large_plot_enabled, "soil_type": plot.soil_type,
                            "vegetation_class": plot.vegetation_class, "trees": summary["trees"], "stems_per_ha": summary["stems_per_ha"], "basal_area_m2_ha": summary["basal_area_m2_ha"],
                            "soil_samples": summary["soil_samples"], "mean_soc_stock_mg_ha": summary["mean_soc_stock_mg_ha"], "agb_measurers": plot.agb_measurers, "soc_measurers": plot.soc_measurers})
        elif sheet == "agb":
            for row in plot_rows(db, user, plot):
                if row["removed_at"]:
                    continue
                observation = row["observation"] or {}
                records.append({**base, "no": row["row_no"], "tag": row["tree"]["tag"], "species": row["tree"]["species"], "dbh_cm": observation.get("dbh_cm"), "circumference_cm": row["circumference_cm"],
                                "x_m": row["x_m"], "y_m": row["y_m"], "height_m": observation.get("height_m"), "height_method": row["height_method"], "condition": observation.get("condition"),
                                "longitude": row["tree"]["longitude"], "latitude": row["tree"]["latitude"], "subplot": row["subplot"], "expansion_factor": row["expansion_factor"],
                                "review_status": observation.get("status"), "observed_at": observation.get("observed_at"), "notes": observation.get("notes")})
        else:
            for sample in plot_samples(db, plot):
                if sample["removed_at"]:
                    continue
                records.append({**base, "no": sample["row_no"], **{key: sample[key] for key in ("sample_code", "photo_code", "soil_type", "depth_top_cm", "depth_bottom_cm", "bulk_density_g_cm3", "organic_carbon_pct", "sand_pct", "silt_pct", "clay_pct", "ash_content_pct", "soc_stock_mg_ha", "collected_on", "collected_by", "notes")}})
    output = io.StringIO(newline="")
    fields = list(records[0]) if records else ["plot"]
    writer = csv.DictWriter(output, fieldnames=fields)
    writer.writeheader()
    writer.writerows({key: safe_csv_cell(value) for key, value in row.items()} for row in records)
    return Response(output.getvalue(), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="primestep-{sheet}-tally.csv"', "Cache-Control": "private, no-store"})
