"""Streaming LiDAR intake. Original bytes and all normalized source points are retained.

Analysis format v1 is little-endian float64, ten columns in C order:
x,y,z,red,green,blue,intensity,classification,return_number,height_above_ground.
Missing optional attributes are NaN. Coordinates and HAG are metres. Display
sampling is never used as the source for annotations or subsequent analysis.
"""
from __future__ import annotations

import csv
import hashlib
import math
from pathlib import Path
from typing import Iterator

import numpy as np
from pyproj import CRS, Transformer

COLUMNS = ["x", "y", "z", "red", "green", "blue", "intensity", "classification", "return_number", "height_above_ground"]
WIDTH = len(COLUMNS)
CHUNK = 50_000
UNITS = {"m": 1.0, "cm": .01, "mm": .001, "ft": .3048, "us-ft": 1200 / 3937}


def metric_crs(value: str) -> CRS:
    try:
        crs = CRS.from_user_input(value)
    except Exception as exc:
        raise ValueError("A valid projected CRS is required, for example EPSG:32749.") from exc
    if not crs.is_projected:
        raise ValueError("Use a projected CRS for LiDAR. Reproject longitude/latitude coordinates before importing.")
    return crs


def validate_frame(coordinate_state: str, crs: str | None, units: str) -> None:
    if units not in UNITS:
        raise ValueError("Units must be m, cm, mm, ft, or us-ft.")
    if coordinate_state not in {"local", "referenced"}:
        raise ValueError("Coordinate state must be local or referenced.")
    if coordinate_state == "referenced":
        frame = metric_crs(crs or "")
        if not math.isclose(frame.axis_info[0].unit_conversion_factor, UNITS[units], rel_tol=1e-6):
            raise ValueError("Declared coordinate units disagree with the projected CRS axis units.")
    elif crs:
        raise ValueError("Local scans must leave CRS empty until a registration is reviewed.")


def csv_chunks(path: Path, axis_map: dict[str, str]) -> Iterator[np.ndarray]:
    if set(axis_map) - set(COLUMNS):
        raise ValueError("Column mapping contains an unsupported attribute.")
    mapping = {key: axis_map.get(key, key) for key in COLUMNS}
    with path.open("r", encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source)
        names = reader.fieldnames or []
        if any(mapping[axis] not in names for axis in ("x", "y", "z")):
            raise ValueError("CSV must contain declared x, y, and z columns. Provide axis_map for alternative column names.")
        present = [(i, mapping[key]) for i, key in enumerate(COLUMNS) if mapping[key] in names]
        rows = []
        for line, row in enumerate(reader, 2):
            try:
                values = [float("nan")] * WIDTH
                for i, name in present:
                    cell = row.get(name)
                    if cell is not None and cell.strip():
                        values[i] = float(cell)
                if not all(math.isfinite(v) for v in values[:3]):
                    raise ValueError("x, y, and z must be finite")
                if any(math.isinf(v) for v in values[3:]):
                    raise ValueError("optional attributes must be finite when supplied")
                rows.append(values)
            except (ValueError, TypeError) as exc:
                raise ValueError(f"CSV line {line}: {exc}") from exc
            if len(rows) == CHUNK:
                yield np.asarray(rows, dtype="<f8")
                rows = []
        if rows:
            yield np.asarray(rows, dtype="<f8")


def las_chunks(path: Path, declared_crs: str | None) -> Iterator[np.ndarray]:
    import laspy

    with laspy.open(path) as source:
        embedded = source.header.parse_crs()
        if embedded and declared_crs and not embedded.equals(CRS.from_user_input(declared_crs)):
            raise ValueError("LAS embedded CRS disagrees with the declared CRS.")
        names = set(source.header.point_format.dimension_names)
        for points in source.chunk_iterator(CHUNK):
            data = np.full((len(points), WIDTH), np.nan, dtype="<f8")
            data[:, :3] = np.column_stack((points.x, points.y, points.z))
            for i, key in enumerate(COLUMNS[3:], 3):
                if key in names:
                    data[:, i] = np.asarray(points[key])
            yield data


def ingest(raw: Path, analysis: Path, *, coordinate_state: str, crs: str | None, units: str, axis_map: dict | None = None) -> dict:
    validate_frame(coordinate_state, crs, units)
    if raw.suffix.lower() not in {".csv", ".las", ".laz"}:
        raise ValueError("Supported scan files are CSV, LAS, and LAZ.")
    source = csv_chunks(raw, axis_map or {}) if raw.suffix.lower() == ".csv" else las_chunks(raw, crs)
    count = 0
    lo, hi = np.full(3, np.inf), np.full(3, -np.inf)
    available = np.zeros(WIDTH, dtype=bool)
    color_max = 0.
    digest = hashlib.sha256()
    with analysis.open("xb") as dest:
        for data in source:
            if not np.isfinite(data[:, :3]).all():
                raise ValueError("Scan contains non-finite coordinates.")
            if np.isinf(data[:, 3:]).any():
                raise ValueError("Scan contains infinite attributes.")
            if (np.nan_to_num(data[:, 3:6], nan=0) < 0).any() or (np.nan_to_num(data[:, 3:6], nan=0) > 65535).any():
                raise ValueError("RGB channels must be in the 0–65535 range.")
            data[:, :3] *= UNITS[units]
            data[:, 9] *= UNITS[units]
            lo = np.minimum(lo, data[:, :3].min(axis=0))
            hi = np.maximum(hi, data[:, :3].max(axis=0))
            available |= np.isfinite(data).any(axis=0)
            color_max = max(color_max, float(np.nan_to_num(data[:, 3:6], nan=0).max()))
            encoded = data.astype("<f8", copy=False).tobytes()
            dest.write(encoded)
            digest.update(encoded)
            count += len(data)
    if not count:
        raise ValueError("The scan contains no points.")
    return {"point_count": count, "bounds": [*lo.tolist(), *hi.tolist()], "attributes": [key for i, key in enumerate(COLUMNS) if available[i]], "color_scale": 65535 if color_max > 255 else (255 if color_max > 1 else 1), "analysis_sha256": digest.hexdigest(), "analysis_format": "primesteps-float64-v1"}


def source_points(path: Path, count: int) -> np.memmap:
    if path.stat().st_size != count * WIDTH * 8:
        raise ValueError("Analysis asset size does not match its manifest.")
    return np.memmap(path, dtype="<f8", mode="r", shape=(count, WIDTH))


def apply_transform(points: np.ndarray, matrix: list | None, already_applied: bool = False) -> np.ndarray:
    if matrix is None or already_applied:
        return np.array(points, copy=True)
    affine = np.asarray(matrix, dtype=float).reshape(4, 4)
    return points @ affine[:3, :3].T + affine[:3, 3]


def transformed_bounds(bounds: list, matrix: list | None, already_applied: bool = False) -> list:
    corners = np.array([[x, y, z] for x in (bounds[0], bounds[3]) for y in (bounds[1], bounds[4]) for z in (bounds[2], bounds[5])])
    points = apply_transform(corners, matrix, already_applied)
    return [*points.min(axis=0).tolist(), *points.max(axis=0).tolist()]


def frame_to_lonlat(crs: str, x: float, y: float) -> tuple[float, float]:
    frame = metric_crs(crs)
    factor = frame.axis_info[0].unit_conversion_factor
    return Transformer.from_crs(frame, "EPSG:4326", always_xy=True).transform(x / factor, y / factor)


def lonlat_to_frame(crs: str, longitude: float, latitude: float) -> tuple[float, float]:
    frame = metric_crs(crs)
    x, y = Transformer.from_crs("EPSG:4326", frame, always_xy=True).transform(longitude, latitude)
    factor = frame.axis_info[0].unit_conversion_factor
    return x * factor, y * factor
