from datetime import date, datetime
from math import isfinite
from typing import Literal
from urllib.parse import urlparse
from pydantic import BaseModel, ConfigDict, Field, field_validator
from shapely.geometry import shape

Condition = Literal["alive", "damaged", "dead", "not_observed", "unknown"]
Role = Literal["viewer", "surveyor", "researcher", "admin"]

# Maximum number of IDs/records accepted in one batch request. PostgreSQL caps a
# single query at 65,535 bind parameters, so keep this comfortably below that.
MAX_BATCH_ITEMS = 50_000


def validate_geometry(value):
    if value is None:
        return None
    if not isinstance(value, dict) or value.get("type") not in {"Polygon", "MultiPolygon"}:
        raise ValueError("Geometry must be a GeoJSON Polygon or MultiPolygon in longitude/latitude")
    try:
        geom = shape(value)
        bounds = geom.bounds
        if geom.is_empty or not geom.is_valid or not all(isfinite(v) for v in bounds):
            raise ValueError("Polygon must be nonempty and must not cross itself")
        if bounds[0] < -180 or bounds[2] > 180 or bounds[1] < -90 or bounds[3] > 90:
            raise ValueError("Polygon coordinates must be WGS84 longitude/latitude")
        if len(str(value)) > 500_000:
            raise ValueError("Geometry exceeds 500 KB")
    except (TypeError, KeyError, IndexError):
        raise ValueError("Invalid GeoJSON coordinates")
    return value


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, allow_inf_nan=False)


class LoginInput(Input):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=256)


class UserInput(Input):
    name: str = Field(min_length=1, max_length=120)
    email: str = Field(pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$", max_length=254)
    password: str = Field(min_length=12, max_length=256)
    role: Role = "viewer"
    site_ids: list[str] = Field(default_factory=list)


class UserPatch(Input):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    role: Role | None = None
    active: bool | None = None
    password: str | None = Field(default=None, min_length=12, max_length=256)
    site_ids: list[str] | None = None


class SiteInput(Input):
    name: str = Field(min_length=1, max_length=180)
    description: str = Field(default="", max_length=20000)
    longitude: float = Field(ge=-180, le=180)
    latitude: float = Field(ge=-90, le=90)
    boundary: dict | None = None
    _geometry = field_validator("boundary")(validate_geometry)


class SurveyInput(Input):
    site_id: str
    name: str = Field(min_length=1, max_length=180)
    acquired_at: date | None = None
    notes: str = Field(default="", max_length=20000)
    coverage: dict | None = None
    _geometry = field_validator("coverage")(validate_geometry)

    @field_validator("acquired_at", mode="before")
    @classmethod
    def unknown_acquisition_date(cls, value):
        return None if isinstance(value, str) and not value.strip() else value


class SurveyPatch(Input):
    revision: int = Field(ge=1)
    name: str | None = Field(default=None, min_length=1, max_length=180)
    acquired_at: date | None = None
    status: Literal["draft", "active", "submitted", "approved", "archived"] | None = None
    notes: str | None = Field(default=None, max_length=20000)
    coverage: dict | None = None
    reason: str = Field(min_length=3, max_length=2000)
    _geometry = field_validator("coverage")(validate_geometry)

    @field_validator("acquired_at", mode="before")
    @classmethod
    def unknown_acquisition_date(cls, value):
        return None if isinstance(value, str) and not value.strip() else value


class TreeInput(Input):
    site_id: str
    tag: str = Field(min_length=1, max_length=80)
    plot: str = Field(default="", max_length=80)
    species: str = Field(default="Calophyllum inophyllum", min_length=1, max_length=180)
    longitude: float = Field(ge=-180, le=180)
    latitude: float = Field(ge=-90, le=90)
    location_source: str = Field(default="field_gps", min_length=1, max_length=120)
    position_accuracy_m: float | None = Field(default=None, ge=0, le=10000)
    notes: str = Field(default="", max_length=20000)
    crown_geojson: dict | None = None
    survey_id: str | None = None
    _geometry = field_validator("crown_geojson")(validate_geometry)


class TreePatch(Input):
    revision: int = Field(ge=1)
    reason: str = Field(min_length=3, max_length=2000)
    survey_id: str | None = None
    tag: str | None = Field(default=None, min_length=1, max_length=80)
    plot: str | None = Field(default=None, max_length=80)
    species: str | None = Field(default=None, min_length=1, max_length=180)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    location_source: str | None = Field(default=None, min_length=1, max_length=120)
    position_accuracy_m: float | None = Field(default=None, ge=0, le=10000)
    notes: str | None = Field(default=None, max_length=20000)
    crown_geojson: dict | None = None
    archived: bool | None = None
    _geometry = field_validator("crown_geojson")(validate_geometry)


class ObservationInput(Input):
    survey_id: str
    observed_at: date | datetime
    dbh_cm: float | None = Field(default=None, gt=0, le=1000)
    height_m: float | None = Field(default=None, gt=0, le=150)
    condition: Condition = "unknown"
    notes: str = Field(default="", max_length=20000)
    measurement_method: str = Field(default="field_measurement", min_length=1, max_length=180)
    missing_reason: str = Field(default="", max_length=2000)


class ObservationCorrection(Input):
    revision: int = Field(ge=1)
    reason: str = Field(min_length=3, max_length=2000)
    observed_at: date | datetime | None = None
    dbh_cm: float | None = Field(default=None, gt=0, le=1000)
    height_m: float | None = Field(default=None, gt=0, le=150)
    condition: Condition | None = None
    notes: str | None = Field(default=None, max_length=20000)
    measurement_method: str | None = Field(default=None, min_length=1, max_length=180)
    missing_reason: str | None = Field(default=None, max_length=2000)


class ReviewInput(Input):
    status: Literal["submitted", "approved", "changes_requested"]
    reason: str = Field(default="", max_length=2000)
    revision: int | None = Field(default=None, ge=1)


class BatchReviewInput(Input):
    site_id: str
    survey_id: str
    observation_ids: list[str] = Field(min_length=1, max_length=MAX_BATCH_ITEMS)
    plot_code: str | None = Field(default=None, min_length=1, max_length=80)
    reason: str = Field(default="Disetujui melalui validasi kelompok plot.", min_length=3, max_length=2000)

    @field_validator("observation_ids")
    @classmethod
    def unique_observations(cls, values):
        if len(values) != len(set(values)):
            raise ValueError("observation_ids must not contain duplicates")
        return values


class LayerInput(Input):
    site_id: str
    survey_id: str
    name: str = Field(min_length=1, max_length=180)
    kind: Literal["rgb", "multispectral", "canopy_height", "quality_mask", "other"]
    tile_url: str = Field(min_length=1, max_length=2000)
    attribution: str = Field(default="", max_length=2000)
    crs: Literal["EPSG:3857"] = "EPSG:3857"
    bounds: list[float] | None = None
    notes: str = Field(default="", max_length=20000)

    @field_validator("tile_url")
    @classmethod
    def url_valid(cls, value):
        parsed = urlparse(value)
        if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
            raise ValueError("Raster tiles require an HTTPS URL without embedded credentials")
        if not all(v in value for v in ("{z}", "{x}", "{y}")):
            raise ValueError("Tile URL must contain {z}, {x}, and {y} placeholders")
        return value

    @field_validator("bounds")
    @classmethod
    def bounds_valid(cls, value):
        if value is not None and (len(value) != 4 or not (-180 <= value[0] < value[2] <= 180 and -90 <= value[1] < value[3] <= 90)):
            raise ValueError("Bounds must be [west,south,east,north] in WGS84")
        return value
