"""Stable categorical LiDAR display colors, independent of sample or region.

Colors are an application palette, not an assertion of classification accuracy.
Original class codes are retained, including codes not in the named palette.
"""
from __future__ import annotations

import colorsys
import re

import numpy as np
from fastapi import HTTPException


_PALETTE = {
    0: ("Created, never classified", (148, 163, 184)),
    1: ("Unclassified", (203, 213, 225)),
    2: ("Ground", (180, 125, 73)),
    3: ("Low vegetation", (190, 242, 100)),
    4: ("Medium vegetation", (74, 222, 128)),
    5: ("High vegetation", (21, 128, 61)),
    6: ("Building", (248, 113, 113)),
    7: ("Low point / noise", (232, 121, 249)),
    8: ("Model key-point (legacy)", (253, 224, 71)),
    9: ("Water", (56, 189, 248)),
    10: ("Rail", (129, 140, 248)),
    11: ("Road surface", (100, 116, 139)),
    12: ("Overlap (legacy)", (251, 146, 60)),
    13: ("Wire guard", (250, 204, 21)),
    14: ("Wire conductor", (244, 114, 182)),
    15: ("Transmission tower", (192, 132, 252)),
    16: ("Wire-structure connector", (45, 212, 191)),
    17: ("Bridge deck", (96, 165, 250)),
    18: ("High noise", (220, 38, 38)),
}
MISSING_COLOR = [0.4, 0.4, 0.4]


def parse_classes(value: str | None) -> tuple[int, ...] | None:
    """Omitted means all; an explicit empty string means no selected classes."""
    if value is None:
        return None
    if not value.strip():
        return ()
    parts = [part.strip() for part in value.split(",")]
    try:
        if any(not re.fullmatch(r"[0-9]+", part) for part in parts):
            raise ValueError()
        codes = tuple(sorted({int(part) for part in parts}))
        if any(code > 255 for code in codes):
            raise ValueError()
        return codes
    except ValueError:
        raise HTTPException(422, "Classes must be comma-separated integer codes from 0 to 255, or empty for no classes.") from None


def class_entry(code: int | None) -> dict:
    if code is None:
        return {"code": None, "label": "Missing / invalid classification", "color": MISSING_COLOR.copy()}
    if code in _PALETTE:
        label, color = _PALETTE[code]
        rgb = [channel / 255 for channel in color]
    else:
        label = f"Class {code} (unmapped)"
        # Golden-angle hues remain deterministic without a mutable palette cache.
        rgb = list(colorsys.hsv_to_rgb((code * 0.618033988749895) % 1, 0.65, 0.9))
    return {"code": code, "label": label, "color": rgb}


def classification_display(values: np.ndarray) -> tuple[list[int | None], np.ndarray, list[dict]]:
    valid = np.isfinite(values) & (values >= 0) & (values <= 255) & (values == np.floor(values))
    codes: list[int | None] = [int(value) if present else None for value, present in zip(values, valid)]
    colors = np.tile(MISSING_COLOR, (len(values), 1))
    seen = sorted({code for code in codes if code is not None})
    for code in seen:
        colors[values == code] = class_entry(code)["color"]
    legend = [class_entry(code) for code in sorted(set(_PALETTE) | set(seen))]
    legend.append(class_entry(None))
    return codes, colors, legend
