"""Prakiraan pertumbuhan per pohon dari riwayat pengukuran DBH yang disetujui.

Modul ini hanya membaca data: tidak ada tabel baru dan tidak ada catatan yang
diubah. Setiap pohon diprakirakan dari tren pengukurannya sendiri dengan
regresi kuadrat terkecil (OLS) terhadap waktu:

* ``linear``      : DBH(t) = a + b·t          (pertambahan diameter tetap per tahun)
* ``exponential`` : ln DBH(t) = a + r·t       (laju pertumbuhan relatif tetap)

Interval prediksi 95 % memakai distribusi t dengan derajat bebas n − 2, sehingga
baru tersedia bila ada minimal tiga titik pengukuran.

Pohon yang baru punya satu tanggal pengukuran mendapat *prakiraan sementara*:
DBH bertambah dengan laju rata-rata (cm/tahun), diambil dari rata-rata pohon lain
di kawasan yang sama yang sudah diukur ulang, atau dari nilai referensi laju tumbuh
Nyamplung yang dimasukkan peneliti. Hasil ini selalu diberi status "provisional". Karbon prakiraan dihitung
dengan persamaan dari model karbon yang sudah disetujui (fungsi ``calculate``
yang sama dengan modul analisis karbon). Hasilnya adalah ekstrapolasi statistik,
bukan model pertumbuhan biologis yang tervalidasi.
"""
from __future__ import annotations

import math
from datetime import date
from types import SimpleNamespace
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from .auth import current_user, ensure_site_access
from .carbon_models import CarbonModel
from .carbon_service import calculate
from .db import get_db
from .models import Observation, Survey, Tree

router = APIRouter(prefix="/api", tags=["forecast"])

Method = Literal["linear", "exponential"]
ProvisionalMode = Literal["auto", "site", "reference", "off"]
# Mode "auto" memakai rata-rata kawasan bila sedikitnya sejumlah pohon ini sudah punya tren sendiri.
MIN_SITE_TREES = 3

METHODS = {
    "linear": {
        "label": "Regresi linier (OLS)",
        "formula": "DBH(t) = a + b·t",
        "description": "Diameter bertambah dengan jumlah sentimeter yang sama setiap tahun.",
    },
    "exponential": {
        "label": "Pertumbuhan eksponensial (OLS pada ln DBH)",
        "formula": "ln DBH(t) = a + r·t  →  DBH(t) = e^a · e^(r·t)",
        "description": "Diameter bertambah dengan persentase yang sama setiap tahun.",
    },
}

DISCLAIMER = (
    "Prakiraan adalah ekstrapolasi statistik dari tren pengukuran tiap pohon. "
    "Ini bukan model pertumbuhan biologis Nyamplung yang tervalidasi; data yang hilang "
    "tidak dianggap nol dan interval hanya tersedia bila ada minimal tiga pengukuran."
)

# Nilai kritis t dua sisi 95 % untuk derajat bebas 1–30; di atasnya ≈ normal.
_T95 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228,
        2.201, 2.179, 2.160, 2.145, 2.131, 2.120, 2.110, 2.101, 2.093, 2.086,
        2.080, 2.074, 2.069, 2.064, 2.060, 2.056, 2.052, 2.048, 2.045, 2.042]
DAYS_PER_YEAR = 365.25


def t_critical(dof: int) -> float:
    if dof < 1:
        raise ValueError("Degrees of freedom must be positive.")
    return _T95[dof - 1] if dof <= len(_T95) else 1.96


def parse_day(value: str | None) -> date | None:
    try:
        return date.fromisoformat(str(value)[:10]) if value else None
    except ValueError:
        return None


def add_years(day: date, years: int) -> date:
    try:
        return day.replace(year=day.year + years)
    except ValueError:  # 29 Februari pada tahun bukan kabisat
        return day.replace(year=day.year + years, day=28)


def fit_trend(points: list[tuple[float, float]], method: str) -> dict | None:
    """Fit OLS pada (t tahun, DBH cm). Mengembalikan None bila tidak dapat di-fit."""
    if method not in METHODS:
        raise ValueError(f"Unknown method {method}.")
    if len(points) < 2 or any(d <= 0 or not math.isfinite(d) for _, d in points):
        return None
    xs = [t for t, _ in points]
    ys = [math.log(d) if method == "exponential" else d for _, d in points]
    n = len(points)
    x_mean, y_mean = sum(xs) / n, sum(ys) / n
    sxx = sum((x - x_mean) ** 2 for x in xs)
    if sxx <= 1e-12:  # semua pengukuran pada tanggal yang sama
        return None
    slope = sum((x - x_mean) * (y - y_mean) for x, y in zip(xs, ys)) / sxx
    intercept = y_mean - slope * x_mean
    residuals = [y - (intercept + slope * x) for x, y in zip(xs, ys)]
    ss_res = sum(r * r for r in residuals)
    ss_tot = sum((y - y_mean) ** 2 for y in ys)
    dof = n - 2
    sigma = math.sqrt(ss_res / dof) if dof > 0 else None
    r2 = (1 - ss_res / ss_tot) if dof > 0 and ss_tot > 1e-12 else None
    return {"method": method, "n": n, "slope": slope, "intercept": intercept, "x_mean": x_mean,
            "sxx": sxx, "dof": dof, "sigma": sigma, "r2": r2}


def predict(fit: dict, x: float) -> tuple[float | None, float | None, float | None]:
    """Prakiraan DBH beserta batas bawah/atas interval prediksi 95 % (bila tersedia)."""
    y = fit["intercept"] + fit["slope"] * x
    low = high = None
    if fit["sigma"] is not None:
        se = fit["sigma"] * math.sqrt(1 + 1 / fit["n"] + (x - fit["x_mean"]) ** 2 / fit["sxx"])
        margin = t_critical(fit["dof"]) * se
        low, high = y - margin, y + margin
    if fit["method"] == "exponential":
        try:
            return math.exp(y), (math.exp(low) if low is not None else None), (math.exp(high) if high is not None else None)
        except OverflowError:
            return None, None, None
    return (y if y > 0 else None), (max(low, 0.0) if low is not None else None), high


def tree_histories(db: Session, site_id: str) -> tuple[list[Tree], dict[str, list[dict]], dict[str, Survey]]:
    """Pengukuran terkini yang disetujui per pohon per survei, urut menurut tanggal."""
    trees = list(db.scalars(select(Tree).where(Tree.site_id == site_id, Tree.archived.is_(False)).order_by(Tree.tag)))
    surveys = {s.id: s for s in db.scalars(select(Survey).where(Survey.site_id == site_id))}
    tree_ids = [t.id for t in trees]
    records = list(db.scalars(select(Observation).where(Observation.tree_id.in_(tree_ids)))) if tree_ids else []
    superseded = {o.supersedes_id for o in records if o.supersedes_id}
    current: dict[tuple[str, str], Observation] = {}
    for obs in sorted(records, key=lambda o: (o.revision, o.created_at or "", o.id)):
        if obs.id not in superseded and obs.survey_id in surveys:
            current[(obs.tree_id, obs.survey_id)] = obs
    histories: dict[str, list[dict]] = {t.id: [] for t in trees}
    for (tree_id, survey_id), obs in current.items():
        if obs.status != "approved":
            continue
        day = parse_day(obs.observed_at) or parse_day(surveys[survey_id].acquired_at)
        if day is None:
            continue
        histories[tree_id].append({
            "date": day, "survey_id": survey_id, "survey_name": surveys[survey_id].name,
            "observation_id": obs.id, "dbh_cm": obs.dbh_cm, "height_m": obs.height_m,
            "condition": obs.condition,
        })
    for rows in histories.values():
        rows.sort(key=lambda r: (r["date"], r["survey_id"]))
    return trees, histories, surveys


def select_model(db: Session, site_id: str, model_id: str | None) -> CarbonModel | None:
    if model_id:
        model = db.get(CarbonModel, model_id)
        if not model or model.site_id != site_id:
            raise HTTPException(404, "Model karbon tidak ditemukan untuk kawasan ini.")
        if model.status != "approved" or model.family == "external":
            raise HTTPException(422, "Prakiraan karbon memerlukan model persamaan yang sudah disetujui.")
        return model
    candidates = [m for m in db.scalars(select(CarbonModel).where(
        CarbonModel.site_id == site_id, CarbonModel.status == "approved", CarbonModel.family != "external"))]
    candidates.sort(key=lambda m: (m.reviewed_at or m.created_at or "", m.id))
    return candidates[-1] if candidates else None


def carbon_for(tree: Tree, dbh: float | None, last: dict, model: CarbonModel | None) -> tuple[float | None, list[str]]:
    if model is None or dbh is None or not math.isfinite(dbh) or dbh <= 0:
        return None, []
    synthetic = SimpleNamespace(status="approved", dbh_cm=dbh, height_m=last.get("height_m"),
                                condition=last.get("condition"))
    values, reasons = calculate(tree, synthetic, model)
    return (values["carbon_kg"] if values else None), reasons


def provisional_tree(tree: Tree, measured: list[dict], targets: list[date], model: CarbonModel | None,
                     provisional: dict, result: dict) -> dict:
    """Prakiraan sementara untuk pohon dengan satu tanggal pengukuran.

    DBH(t) = DBH terakhir + g · (t − tanggal pengukuran terakhir), dengan g = laju
    pertambahan diameter rata-rata (cm/tahun) dari rata-rata kawasan atau dari nilai
    referensi yang dimasukkan peneliti. Tidak ada interval prediksi karena tidak ada
    sebaran pertumbuhan pohon itu sendiri.
    """
    last = measured[-1]
    rate = provisional["rate"]
    flags = [
        f"Prakiraan sementara: pohon ini baru punya {len(measured)} pengukuran DBH, sehingga memakai laju "
        f"rata-rata {rate:.2f}".replace(".", ",") + f" cm/tahun ({provisional['label']}).",
        "Interval prediksi tidak tersedia untuk prakiraan sementara. Ganti dengan prakiraan dari tren pohon "
        "sendiri setelah ada pengukuran ulang.",
    ]
    if rate < 0:
        flags.append("Laju rata-rata bernilai negatif; periksa data pohon yang dipakai sebagai acuan.")
    current_carbon, current_reasons = carbon_for(tree, last["dbh_cm"], last, model)
    result.update(status="provisional", reasons=[])
    result["fit"] = {
        "provisional": True, "source": provisional["source"], "source_label": provisional["label"],
        "n": len(measured), "r2": None, "residual_sd": None, "span_years": 0.0,
        "dbh_growth_cm_per_year": rate, "relative_growth_pct_per_year": rate / last["dbh_cm"] * 100,
        "interval_available": False, "site_trees": provisional.get("site_trees"),
    }
    result["current"] = {"date": last["date"].isoformat(), "dbh_cm": last["dbh_cm"], "carbon_kg": current_carbon}
    carbon_notes: list[str] = list(current_reasons)
    for target in targets:
        years_ahead = (target - last["date"]).days / DAYS_PER_YEAR
        dbh = last["dbh_cm"] + rate * years_ahead
        dbh = dbh if dbh > 0 else None
        carbon, reasons = carbon_for(tree, dbh, last, model)
        carbon_notes.extend(reasons)
        result["forecast"].append({
            "date": target.isoformat(), "years_ahead": years_ahead, "dbh_cm": dbh, "dbh_low": None,
            "dbh_high": None, "carbon_kg": carbon, "carbon_low": None, "carbon_high": None,
        })
    if any(p["dbh_cm"] is None for p in result["forecast"]):
        flags.append("Sebagian prakiraan DBH tidak valid (≤ 0 cm) dan dikosongkan.")
    if model is not None and model.family == "power_dbh_height" and last.get("height_m"):
        flags.append(f"Tinggi diasumsikan tetap {last['height_m']} m karena model memakai tinggi.")
    for note in dict.fromkeys(carbon_notes):
        flags.append(f"Karbon: {note}")
    result["flags"] = flags
    return result


def forecast_tree(tree: Tree, history: list[dict], method: str, targets: list[date],
                  model: CarbonModel | None, provisional: dict | None = None) -> dict:
    measured = [h for h in history if h["dbh_cm"] is not None and math.isfinite(h["dbh_cm"]) and h["dbh_cm"] > 0]
    result = {
        "tree_id": tree.id, "tag": tree.tag, "plot": tree.plot, "species": tree.species,
        "status": "ok", "reasons": [], "flags": [],
        # Karbon tiap pengukuran terukur memakai DBH, tinggi, dan kondisi pengukuran itu sendiri.
        "history": [{**h, "date": h["date"].isoformat(), "carbon_kg": carbon_for(tree, h["dbh_cm"], h, model)[0]}
                    for h in history],
        "fit": None, "current": None, "forecast": [],
    }
    if history and history[-1]["condition"] == "dead":
        result.update(status="excluded", reasons=["Pengukuran terakhir mencatat pohon mati; pertumbuhan tidak diprakirakan."])
        return result
    if len({h["date"] for h in measured}) < 2:
        if provisional and provisional.get("rate") is not None and measured:
            return provisional_tree(tree, measured, targets, model, provisional, result)
        reason = f"Butuh minimal 2 pengukuran DBH yang disetujui pada tanggal berbeda (tersedia {len(measured)})."
        if provisional and provisional.get("unavailable"):
            reason += " " + provisional["unavailable"]
        result.update(status="insufficient_history", reasons=[reason])
        return result

    origin = measured[0]["date"]
    to_years = lambda day: (day - origin).days / DAYS_PER_YEAR
    fit = fit_trend([(to_years(h["date"]), h["dbh_cm"]) for h in measured], method)
    if fit is None:
        result.update(status="insufficient_history", reasons=["Tren tidak dapat dihitung dari pengukuran yang tersedia."])
        return result

    last = measured[-1]
    span = to_years(last["date"])
    flags = []
    if fit["n"] == 2:
        flags.append("Hanya 2 pengukuran: garis tren melewati kedua titik persis dan interval prediksi belum dapat dihitung.")
    if span < 1:
        flags.append(f"Rentang data hanya {round(span * 12)} bulan; ekstrapolasi bertahun-tahun ke depan sangat tidak pasti.")
    if fit["slope"] < 0:
        flags.append("Tren DBH menurun; periksa kemungkinan galat ukur atau kerusakan pohon.")

    growth = fit["slope"] if method == "linear" else last["dbh_cm"] * (math.exp(fit["slope"]) - 1)
    current_carbon, current_reasons = carbon_for(tree, last["dbh_cm"], last, model)
    result["fit"] = {
        "n": fit["n"], "r2": fit["r2"], "residual_sd": fit["sigma"], "span_years": span,
        "slope": fit["slope"], "intercept": fit["intercept"], "origin_date": origin.isoformat(),
        "dbh_growth_cm_per_year": growth,
        "relative_growth_pct_per_year": (math.exp(fit["slope"]) - 1) * 100 if method == "exponential"
            else (fit["slope"] / last["dbh_cm"] * 100),
        "interval_available": fit["sigma"] is not None,
    }
    result["current"] = {"date": last["date"].isoformat(), "dbh_cm": last["dbh_cm"], "carbon_kg": current_carbon}

    carbon_notes: list[str] = list(current_reasons)
    for target in targets:
        x = to_years(target)
        dbh, low, high = predict(fit, x)
        carbon, reasons = carbon_for(tree, dbh, last, model)
        carbon_notes.extend(reasons)
        bounds = [c for c in (carbon_for(tree, low, last, model)[0], carbon_for(tree, high, last, model)[0]) if c is not None]
        result["forecast"].append({
            "date": target.isoformat(), "years_ahead": x - span,
            "dbh_cm": dbh, "dbh_low": low, "dbh_high": high, "carbon_kg": carbon,
            "carbon_low": min(bounds) if len(bounds) == 2 else None,
            "carbon_high": max(bounds) if len(bounds) == 2 else None,
        })
    if any(p["dbh_cm"] is None for p in result["forecast"]):
        flags.append("Sebagian prakiraan DBH tidak valid (≤ 0 cm) dan dikosongkan.")
    if model is not None and model.family == "power_dbh_height" and last.get("height_m"):
        flags.append(f"Tinggi diasumsikan tetap {last['height_m']} m karena model memakai tinggi.")
    for note in dict.fromkeys(carbon_notes):  # urutan dipertahankan, tanpa duplikat
        flags.append(f"Karbon: {note}")
    result["flags"] = flags
    return result


def choose_provisional_rate(mode: str, site_rate: float | None, site_trees: int,
                            reference_rate: float | None) -> dict | None:
    """Pilih laju rata-rata untuk prakiraan sementara.

    ``auto``      : rata-rata kawasan bila sudah ada ≥ MIN_SITE_TREES pohon dengan tren sendiri,
                    selain itu nilai referensi.
    ``site``      : hanya rata-rata kawasan.
    ``reference`` : hanya nilai referensi dari peneliti.
    ``off``       : tanpa prakiraan sementara.
    Mengembalikan None untuk ``off``; dict dengan ``rate`` None berarti sumber belum tersedia.
    """
    if mode == "off":
        return None
    site = ({"rate": site_rate, "source": "site", "site_trees": site_trees,
             "label": f"rata-rata kawasan dari {site_trees} pohon yang sudah diukur ulang"}
            if site_rate is not None else None)
    reference = ({"rate": reference_rate, "source": "reference", "site_trees": site_trees,
                  "label": "nilai referensi laju tumbuh Nyamplung yang dimasukkan peneliti"}
                 if reference_rate is not None else None)
    if mode == "site":
        return site or {"rate": None, "unavailable": "Belum ada pohon yang diukur ulang untuk menghitung rata-rata kawasan."}
    if mode == "reference":
        return reference or {"rate": None, "unavailable": "Masukkan laju referensi (cm/tahun) untuk prakiraan sementara."}
    if site and site_trees >= MIN_SITE_TREES:
        return site
    return reference or site or {"rate": None, "unavailable":
                                 "Belum ada pohon yang diukur ulang dan belum ada laju referensi."}


@router.get("/forecast/methods")
def forecast_methods(user=Depends(current_user)):
    return {"methods": [{"id": key, **value} for key, value in METHODS.items()], "disclaimer": DISCLAIMER}


@router.get("/forecast/trees")
def forecast_trees(
    site_id: str,
    method: Method = "linear",
    horizon_years: int = Query(5, ge=1, le=50),
    step_years: int = Query(1, ge=1, le=10),
    model_id: str | None = None,
    tree_id: str | None = None,
    provisional: ProvisionalMode = "auto",
    reference_growth_cm_per_year: float | None = Query(None, gt=0, le=10),
    db: Session = Depends(get_db),
    user=Depends(current_user),
):
    ensure_site_access(db, user, site_id)
    trees, histories, _ = tree_histories(db, site_id)
    model = select_model(db, site_id, model_id)

    measured_days = [h["date"] for rows in histories.values() for h in rows if h["dbh_cm"]]
    reference = max(measured_days) if measured_days else None
    targets = [add_years(reference, k) for k in range(step_years, horizon_years + 1, step_years)] if reference else []
    if reference and (not targets or targets[-1] != add_years(reference, horizon_years)):
        targets.append(add_years(reference, horizon_years))

    if tree_id and not any(t.id == tree_id for t in trees):
        raise HTTPException(404, "Pohon tidak ditemukan pada kawasan ini.")

    # Tahap 1: tren dari pengukuran tiap pohon. Rata-rata kawasan selalu dihitung dari
    # semua pohon, juga ketika hanya satu pohon yang diminta.
    rows = [forecast_tree(tree, histories[tree.id], method, targets, model) for tree in trees]
    site_rates = [r["fit"]["dbh_growth_cm_per_year"] for r in rows
                  if r["status"] == "ok" and r["fit"] and math.isfinite(r["fit"]["dbh_growth_cm_per_year"])]
    site_rate = sum(site_rates) / len(site_rates) if site_rates else None

    # Tahap 2: prakiraan sementara untuk pohon yang baru punya satu tanggal pengukuran.
    chosen = choose_provisional_rate(provisional, site_rate, len(site_rates), reference_growth_cm_per_year)
    if chosen is not None:
        rows = [forecast_tree(tree, histories[tree.id], method, targets, model, chosen)
                if row["status"] == "insufficient_history" else row
                for tree, row in zip(trees, rows)]
    if tree_id:
        rows = [r for r in rows if r["tree_id"] == tree_id]

    # Total kawasan hanya menjumlahkan pohon yang karbonnya tersedia di semua titik waktu,
    # supaya kurva total tidak naik-turun karena jumlah pohon berubah.
    complete = [r for r in rows if r["status"] in {"ok", "provisional"} and r["current"]
                and r["current"]["carbon_kg"] is not None
                and r["forecast"] and all(p["carbon_kg"] is not None for p in r["forecast"])]
    summary = {
        "trees_total": len(rows),
        "trees_forecast": sum(r["status"] == "ok" for r in rows),
        "trees_provisional": sum(r["status"] == "provisional" for r in rows),
        "trees_insufficient": sum(r["status"] == "insufficient_history" for r in rows),
        "trees_excluded": sum(r["status"] == "excluded" for r in rows),
        "trees_in_carbon_total": len(complete),
        "trees_provisional_in_total": sum(r["status"] == "provisional" for r in complete),
        "carbon_current_kg": sum(r["current"]["carbon_kg"] for r in complete) if complete else None,
        "carbon_series": [{"date": target.isoformat(),
                           "carbon_kg": sum(r["forecast"][i]["carbon_kg"] for r in complete)}
                          for i, target in enumerate(targets)] if complete else [],
    }
    return {
        "site_id": site_id, "method": method, "method_info": METHODS[method],
        "horizon_years": horizon_years, "step_years": step_years,
        "reference_date": reference.isoformat() if reference else None,
        "targets": [t.isoformat() for t in targets],
        "model": None if model is None else {"id": model.id, "name": model.name, "version": model.version,
                                             "family": model.family, "is_demo": model.is_demo},
        "disclaimer": DISCLAIMER, "summary": summary, "trees": rows,
        "provisional": {
            "mode": provisional,
            "source": chosen["source"] if chosen and chosen.get("rate") is not None else None,
            "rate_cm_per_year": chosen["rate"] if chosen else None,
            "label": chosen["label"] if chosen and chosen.get("rate") is not None else None,
            "unavailable": chosen.get("unavailable") if chosen else None,
            "site_rate_cm_per_year": site_rate,
            "site_trees": len(site_rates),
            "reference_rate_cm_per_year": reference_growth_cm_per_year,
            "min_site_trees_for_auto": MIN_SITE_TREES,
        },
    }
