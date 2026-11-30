"""Scientific bookkeeping, deliberately separate from any claim of field validation.

Power equations use researcher-provided coefficients in canonical input units.
Uncertainty arithmetic only runs under explicitly selected covariance assumptions.
"""
from __future__ import annotations

import copy
import hashlib
import json
import math
import uuid
from datetime import date, datetime, timezone

from fastapi import HTTPException
from sqlalchemy import select

from .models import Observation, Site, Survey, Tree
from .carbon_models import CarbonBaseline, CarbonEstimate, CarbonModel, CarbonRun


def now():
    return datetime.now(timezone.utc).isoformat()


def uid(prefix):
    return f"{prefix}-{uuid.uuid4().hex}"


def columns(record):
    return {c.name: copy.deepcopy(getattr(record, c.name)) for c in record.__table__.columns}


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def survey_for_site(db, survey_id, site_id):
    survey = db.get(Survey, survey_id)
    if not survey or survey.site_id != site_id:
        raise HTTPException(422, "Survey must belong to the selected site.")
    return survey


def latest_observations(db, survey_id):
    records = list(db.scalars(select(Observation).where(Observation.survey_id == survey_id)))
    superseded = {o.supersedes_id for o in records if o.supersedes_id}
    latest = {}
    for obs in sorted(records, key=lambda o: (o.revision, o.created_at, o.id)):
        if obs.id not in superseded:
            latest[obs.tree_id] = obs
    return latest


def stale_context(db, estimates):
    """Read provenance dependencies in batches for inventories of many trees."""
    estimates = list(estimates)
    prior_ids = {e.provenance.get('historical_conditioning', {}).get('prior_estimate_id') for e in estimates} - {None}
    priors = {e.id:e for e in db.scalars(select(CarbonEstimate).where(CarbonEstimate.id.in_(prior_ids)))} if prior_ids else {}
    observations = {e.observation_id for e in [*estimates, *priors.values()]}
    return {
        'priors': priors,
        'superseded': set(db.scalars(select(Observation.supersedes_id).where(Observation.supersedes_id.in_(observations)))),
        'trees': {t.id:t for t in db.scalars(select(Tree).where(Tree.id.in_({e.tree_id for e in estimates})))},
        'surveys': {s.id:s for s in db.scalars(select(Survey).where(Survey.id.in_({e.survey_id for e in [*estimates, *priors.values()]})))}
    }


def stale_reasons(db, estimate, context=None):
    context = context if context is not None else stale_context(db, [estimate])
    reasons = []
    if estimate.observation_id in context['superseded']:
        reasons.append("A newer correction supersedes the input observation.")
    tree = context['trees'].get(estimate.tree_id)
    frozen_tree = estimate.provenance.get("tree", {})
    if tree and frozen_tree.get("revision") is not None and tree.revision != frozen_tree["revision"]:
        reasons.append("Tree identity or geometry was revised after this estimate.")
    survey = context['surveys'].get(estimate.survey_id)
    original_date = estimate.provenance.get('survey', {}).get('acquired_at')
    if survey and original_date and original_date != survey.acquired_at:
        reasons.append('Survey acquisition date was corrected after this estimate.')
    for flag in estimate.quality_flags:
        if isinstance(flag, dict) and flag.get("code") == "stale":
            reasons.append(flag.get("reason", "An upstream input changed."))
    prior_id = estimate.provenance.get("historical_conditioning", {}).get("prior_estimate_id")
    # Check direct prior inputs without recursively walking an unbounded history.
    if prior_id:
        prior = context['priors'].get(prior_id)
        if prior and prior.observation_id in context['superseded']:
            reasons.append("The historical prior observation was corrected.")
    return reasons


def mark_estimates_stale(db, observation_id=None, tree_id=None, reason="An upstream input changed."):
    query = select(CarbonEstimate)
    if observation_id:
        query = query.where(CarbonEstimate.observation_id == observation_id)
    elif tree_id:
        query = query.where(CarbonEstimate.tree_id == tree_id)
    else:
        raise ValueError("An observation_id or tree_id is required.")
    for estimate in db.scalars(query):
        estimate.quality_flags = [*estimate.quality_flags, {"code": "stale", "reason": reason, "at": now()}]


def estimate_view(db, estimate, context=None):
    context = context if context is not None else stale_context(db, [estimate])
    result = columns(estimate)
    result["stale_reasons"] = stale_reasons(db, estimate, context)
    result["stale"] = bool(result["stale_reasons"])
    tree = context['trees'].get(estimate.tree_id)
    result["tree_tag"] = tree.tag if tree else estimate.tree_id
    return result


def model_view(model):
    result = columns(model)
    # Requirements must describe the selected equation, not generic metadata
    # collected by the inventory workflow. The Nyamplung equation is a direct
    # DBH -> carbon equation; species label, condition, height and coordinates
    # are not calculation inputs once this model has been explicitly selected.
    requirements = ["approved current observation"]
    if model.family != "nyamplung_quadratic":
        requirements.append("species within applicability")
    if model.family in {"nyamplung_quadratic", "power_dbh", "power_dbh_height"}:
        requirements.append("dbh_cm > 0")
    if model.family == "power_dbh_height":
        requirements.append("height_m > 0")
    if model.family == "nyamplung_quadratic":
        requirements.append("DBH derived from circumference using K / 3.14 when circumference is the source measurement")
    if model.family == "external":
        requirements.append("import outputs with explicit source and input provenance")
    result["requirements"] = requirements
    if model.family == "nyamplung_quadratic":
        p = model.parameters
        result["formula"] = (
            f"D = K / {p.get('circumference_divisor', 3.14)}; "
            f"C = {p.get('quadratic_a')} × D² {p.get('quadratic_b'):+} × D {p.get('quadratic_c'):+}"
        )
        result["validation_notice"] = (
            "Nyamplung quadratic method configured from the supplied thesis reference. "
            "Software implementation agreement does not establish independent biological validation."
        )
    elif model.family == "external":
        result["formula"] = "Externally calculated; method and units are recorded in the source reference."
        result["validation_notice"] = "Imported outputs require an explicit scientific source and provenance."
    else:
        result["formula"] = "biomass_kg = coefficient × dbh_cm^dbh_exponent × height_m^height_exponent × wood_density_g_cm3^wood_density_exponent; carbon_kg = biomass_kg × carbon_fraction"
        result["validation_notice"] = ("Synthetic demonstration equation; not a validated Nyamplung model." if model.is_demo else "Researcher approval records method acceptance; independent field validation is an external research requirement.")
    return result


def validate_model_values(payload):
    family, params = payload.family, payload.parameters
    if family == "external":
        return
    if family == "nyamplung_quadratic":
        required = {"quadratic_a", "quadratic_b", "quadratic_c", "circumference_divisor"}
        missing = required - params.keys()
        if missing:
            raise HTTPException(422, f"Missing Nyamplung parameters: {', '.join(sorted(missing))}.")
        allowed = required | {"relative_sd"}
        unknown = params.keys() - allowed
        if unknown:
            raise HTTPException(422, f"Unsupported Nyamplung parameters: {', '.join(sorted(unknown))}.")
        if any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in params.values()):
            raise HTTPException(422, "All Nyamplung equation parameters must be finite numbers.")
        if params["quadratic_a"] <= 0 or params["circumference_divisor"] <= 0:
            raise HTTPException(422, "quadratic_a and circumference_divisor must be positive.")
        if params.get("relative_sd", 0) < 0:
            raise HTTPException(422, "relative_sd cannot be negative.")
        # This equation has no height term. Only diameter bounds, when
        # explicitly configured for the model, can constrain its input.
        for low, high in (("min_dbh_cm", "max_dbh_cm"),):
            bounds = payload.applicability
            if low in bounds and high in bounds and bounds[low] > bounds[high]:
                raise HTTPException(422, f"{low} cannot exceed {high}.")
        return
    required = {"coefficient", "dbh_exponent", "carbon_fraction"}
    if family == "power_dbh_height":
        required.add("height_exponent")
    missing = required - params.keys()
    if missing:
        raise HTTPException(422, f"Missing model parameters: {', '.join(sorted(missing))}.")
    allowed = required | {"wood_density_g_cm3", "wood_density_exponent", "relative_sd"}
    unknown = params.keys() - allowed
    if unknown:
        raise HTTPException(422, f"Unsupported parameters: {', '.join(sorted(unknown))}.")
    if any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in params.values()):
        raise HTTPException(422, "All equation parameters must be finite numbers.")
    if params["coefficient"] <= 0 or not 0 < params["carbon_fraction"] <= 1:
        raise HTTPException(422, "Coefficient must be positive and carbon_fraction must be in (0, 1].")
    if any(abs(params[k]) > 10 for k in ("dbh_exponent", "height_exponent", "wood_density_exponent") if k in params):
        raise HTTPException(422, "Exponents must be between -10 and 10.")
    if "wood_density_exponent" in params and "wood_density_g_cm3" not in params:
        raise HTTPException(422, "wood_density_exponent requires wood_density_g_cm3.")
    if params.get("wood_density_g_cm3", 1) <= 0 or params.get("relative_sd", 0) < 0:
        raise HTTPException(422, "Wood density must be positive; relative_sd cannot be negative.")
    for low, high in (("min_dbh_cm", "max_dbh_cm"), ("min_height_m", "max_height_m")):
        bounds = payload.applicability
        if low in bounds and high in bounds and bounds[low] > bounds[high]:
            raise HTTPException(422, f"{low} cannot exceed {high}.")


def tree_input(tree, obs, survey):
    return {
        "tree": {"id": tree.id, "tag": tree.tag, "species": tree.species, "revision": tree.revision,
                 "latitude": tree.latitude, "longitude": tree.longitude, "plot": tree.plot},
        "observation": {"id": obs.id, "revision": obs.revision, "observed_at": obs.observed_at,
                        "dbh_cm": obs.dbh_cm, "height_m": obs.height_m, "condition": obs.condition,
                        "measurement_method": getattr(obs, "measurement_method", None)},
        "survey": {"id": survey.id, "acquired_at": survey.acquired_at},
    }


def calculate(tree, observation, model):
    """Calculate carbon using only the inputs required by the selected family.

    The thesis-based Nyamplung equation uses DBH only. Condition, height,
    species text, and georeferencing are inventory/context attributes; they do
    not gate this equation. Other generic biomass equations retain their own
    species, living-condition, and height requirements.
    """
    if observation is None:
        return None, ["No observation exists for this tree and survey."]

    reasons = []
    if observation.status != "approved":
        reasons.append("The latest observation requires researcher approval.")

    family = model.family
    p = model.parameters
    diameter = observation.dbh_cm

    if family == "nyamplung_quadratic":
        # Hasnah et al. / thesis equation:
        # C = a * DBH^2 + b * DBH + c. Height is not part of this equation.
        if diameter is None or not math.isfinite(diameter) or diameter <= 0:
            reasons.append("A positive measured dbh_cm (in cm) is required.")
        elif (model.applicability.get("min_dbh_cm") is not None
              and diameter < model.applicability["min_dbh_cm"]):
            reasons.append(
                f"dbh_cm={diameter} is below model minimum {model.applicability['min_dbh_cm']}."
            )
        elif (model.applicability.get("max_dbh_cm") is not None
              and diameter > model.applicability["max_dbh_cm"]):
            reasons.append(
                f"dbh_cm={diameter} is above model maximum {model.applicability['max_dbh_cm']}."
            )
    else:
        # Generic biomass methods can depend on these inventory attributes.
        condition = getattr(observation, "condition", None)
        if condition not in {"alive", "healthy", "damaged"}:
            reasons.append(
                f"Condition '{condition or 'unknown'}' is outside the living-biomass method; absence is not zero carbon."
            )

        allowed_species = {
            str(value).casefold().strip()
            for value in (model.species or [])
            if value is not None and str(value).strip()
        }
        observed_species = str(getattr(tree, "species", None) or "").casefold().strip()
        if allowed_species and observed_species not in allowed_species:
            label = getattr(tree, "species", None) or "unknown"
            reasons.append(f"Species '{label}' is outside this model's applicability.")

        required_fields = ["dbh_cm"]
        if family == "power_dbh_height":
            required_fields.append("height_m")

        for field in required_fields:
            value = getattr(observation, field, None)
            if value is None or not math.isfinite(value) or value <= 0:
                reasons.append(f"A positive measured {field} is required.")
                continue
            for prefix, compare in (("min", lambda v, b: v < b), ("max", lambda v, b: v > b)):
                bound = model.applicability.get(f"{prefix}_{field}")
                if bound is not None and compare(value, bound):
                    reasons.append(f"{field}={value} is outside model {prefix} {bound}.")

        if family == "external":
            reasons.append("This model is import-only. Import outputs from the referenced scientific pipeline.")

    if reasons:
        return None, reasons

    try:
        if family == "nyamplung_quadratic":
            carbon = (
                p["quadratic_a"] * diameter ** 2
                + p["quadratic_b"] * diameter
                + p["quadratic_c"]
            )
            # This equation directly returns carbon; no biomass or carbon
            # fraction conversion is applied.
            biomass = None
        else:
            biomass = p["coefficient"] * diameter ** p["dbh_exponent"]
            if family == "power_dbh_height":
                biomass *= observation.height_m ** p["height_exponent"]
            biomass *= p.get("wood_density_g_cm3", 1.0) ** p.get("wood_density_exponent", 0.0)
            carbon = biomass * p["carbon_fraction"]

        sigma = carbon * p["relative_sd"] if p.get("relative_sd") is not None else None
        if not math.isfinite(carbon) or carbon < 0 or (biomass is not None and (not math.isfinite(biomass) or biomass < 0)):
            raise ValueError("Non-finite result")
    except (OverflowError, ValueError, ZeroDivisionError, KeyError, TypeError):
        return None, ["The model produced a non-finite result. Review coefficients and input units."]

    return {"biomass_kg": biomass, "carbon_kg": carbon, "stddev_kg": sigma}, []


def make_estimate(db, tree, observation, survey, model, actor_id, run_id=None, values=None, source=None):
    values = values or calculate(tree, observation, model)[0]
    if values is None:
        raise HTTPException(422, "Cannot create an estimate without valid measured inputs.")
    provenance = tree_input(tree, observation, survey)
    input_units = {"dbh_cm": "cm"}
    if model.family == "nyamplung_quadratic":
        input_units["circumference_divisor"] = model.parameters.get("circumference_divisor", 3.14)
    else:
        input_units.update({"height_m": "m", "wood_density_g_cm3": "g/cm3"})
    provenance.update({"model": model_view(model), "source": source or {"type": "registered_equation", "method": "nyamplung_quadratic_v1" if model.family == "nyamplung_quadratic" else "power_equation_v1"},
                       "input_units": input_units})
    sigma = values.get("stddev_kg")
    uncertainty = {"status": "not_assessed" if sigma is None else "provided_standard_deviation",
                   "stddev_kg": sigma, "method": "relative_model_sd" if source is None and sigma is not None else (source or {}).get("uncertainty_method"),
                   "inputs": {"relative_sd": model.parameters.get("relative_sd")} if source is None else (source or {}).get("uncertainty_inputs", {}),
                   "covariance": "Unspecified between dates and trees; comparison requires explicit assumptions.",
                   "scope": "Researcher-supplied model standard deviation; field measurement error is only included if the referenced model assesses it."}
    estimate = CarbonEstimate(id=uid("estimate"), site_id=tree.site_id, tree_id=tree.id, survey_id=survey.id,
        observation_id=observation.id, observation_revision=observation.revision, model_id=model.id, run_id=run_id,
        pool=model.pool, biomass_kg=values.get("biomass_kg"), carbon_kg=values.get("carbon_kg"), stddev_kg=sigma,
        units="kgC", uncertainty=uncertainty, provenance=provenance, quality_flags=[], status="draft",
        is_demo=bool(model.is_demo or survey.is_demo), created_by=actor_id, created_at=now())
    db.add(estimate)
    return estimate


def run_calculation(db, payload, actor_id):
    survey = survey_for_site(db, payload.survey_id, payload.site_id)
    model = db.get(CarbonModel, payload.model_id)
    if not model or model.site_id != payload.site_id:
        raise HTTPException(422, "Model must belong to the selected site.")
    if model.status != "approved":
        raise HTTPException(422, "Approve the biological model before calculating estimates.")
    key = payload.idempotency_key or uid("request")
    existing = db.scalar(select(CarbonRun).where(CarbonRun.site_id == payload.site_id, CarbonRun.idempotency_key == key))
    if existing:
        if existing.survey_id != payload.survey_id or existing.model_id != payload.model_id:
            raise HTTPException(409, "Idempotency key was already used for different inputs.")
        return existing
    observations = latest_observations(db, survey.id)
    trees = list(db.scalars(select(Tree).where(Tree.site_id == payload.site_id, Tree.archived == False)))
    run = CarbonRun(id=uid("run"), site_id=payload.site_id, survey_id=survey.id, model_id=model.id,
        idempotency_key=key, status="running", inputs={"model": model_view(model), "survey": columns(survey),
        "observation_ids": [o.id for o in observations.values()]}, diagnostics=[], estimate_ids=[], created_by=actor_id, created_at=now())
    db.add(run)
    db.flush()
    diagnostics, ids = [], []
    for tree in trees:
        obs = observations.get(tree.id)
        values, reasons = calculate(tree, obs, model)
        if reasons:
            diagnostics.append({"tree_id": tree.id, "tree_tag": tree.tag, "status": "unavailable", "reasons": reasons})
            continue
        estimate = make_estimate(db, tree, obs, survey, model, actor_id, run_id=run.id, values=values)
        ids.append(estimate.id)
    run.estimate_ids = ids
    run.diagnostics = diagnostics
    run.status = "completed_with_exclusions" if ids and diagnostics else ("completed" if ids else "unavailable")
    run.finished_at = now()
    db.flush()
    return run


def active_approved(db, site_id, survey_id, model_id=None, pool=None):
    query = select(CarbonEstimate).where(CarbonEstimate.site_id == site_id, CarbonEstimate.survey_id == survey_id, CarbonEstimate.status == "approved")
    if model_id:
        query = query.where(CarbonEstimate.model_id == model_id)
    if pool:
        query = query.where(CarbonEstimate.pool == pool)
    estimates = list(db.scalars(query.order_by(CarbonEstimate.created_at, CarbonEstimate.id)))
    latest = {}
    for estimate in estimates:
        latest[(estimate.tree_id, estimate.pool, estimate.model_id)] = estimate
    return list(latest.values())


def create_baseline(db, payload, actor):
    survey = survey_for_site(db, payload.survey_id, payload.site_id)
    candidates = active_approved(db, payload.site_id, survey.id, payload.model_id)
    context = stale_context(db, candidates)
    estimates = [e for e in candidates if not stale_reasons(db, e, context) and e.carbon_kg is not None]
    if not estimates:
        raise HTTPException(422, "No current approved estimates are available. Calculate/import, review, and resolve stale inputs first.")
    if len({(e.pool, e.model_id) for e in estimates}) != 1:
        raise HTTPException(422, "Select one model_id and carbon pool for a comparable baseline.")
    site = db.get(Site, payload.site_id)
    prior = list(db.scalars(select(CarbonBaseline).where(CarbonBaseline.site_id == payload.site_id, CarbonBaseline.name == payload.name)))
    baseline = CarbonBaseline(id=uid("baseline"), site_id=payload.site_id, survey_id=survey.id, name=payload.name,
        version=max([b.version for b in prior], default=0) + 1, estimate_ids=[e.id for e in estimates],
        snapshot={"site": columns(site), "survey": columns(survey), "estimates": [estimate_view(db, e, context) for e in estimates],
                  "model": model_view(db.get(CarbonModel, estimates[0].model_id)), "scope": "Approved observed trees with current inputs; missing trees are excluded.",
                  "excluded": [{"tree_id": e.tree_id, "estimate_id": e.id, "reasons": stale_reasons(db, e, context)} for e in candidates if e not in estimates]},
        approved_by=actor.id, approved_at=now(), is_demo=any(e.is_demo for e in estimates))
    db.add(baseline)
    db.flush()
    return baseline


def interval_years(start, end):
    try:
        days = (date.fromisoformat(end[:10]) - date.fromisoformat(start[:10])).days
    except (TypeError, ValueError):
        raise HTTPException(422, "Both surveys require valid ISO acquisition dates.")
    if days <= 0:
        raise HTTPException(422, "The comparison survey must be later than the baseline survey.")
    return days, days / 365.2425


def _point_in_ring(x, y, ring):
    inside = False
    for a, b in zip(ring, ring[1:] + ring[:1]):
        if (a[1] > y) != (b[1] > y) and x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]:
            inside = not inside
    return inside


def in_area(longitude, latitude, geometry):
    if not geometry:
        return True
    if geometry.get("type") == "Feature":
        geometry = geometry["geometry"]
    polygons = [geometry["coordinates"]] if geometry.get("type") == "Polygon" else geometry.get("coordinates", []) if geometry.get("type") == "MultiPolygon" else []
    return any(rings and _point_in_ring(longitude, latitude, rings[0]) and not any(_point_in_ring(longitude, latitude, ring) for ring in rings[1:]) for rings in polygons)


def compare(db, site_id, baseline_id, survey_id, temporal_correlation=None, assume_tree_independence=False, selected_tree_ids=None, area=None):
    baseline = db.get(CarbonBaseline, baseline_id)
    if not baseline or baseline.site_id != site_id:
        raise HTTPException(404, "Baseline not found in the selected site.")
    survey = survey_for_site(db, survey_id, site_id)
    days, years = interval_years(baseline.snapshot["survey"]["acquired_at"], survey.acquired_at)
    if temporal_correlation is not None and (not math.isfinite(temporal_correlation) or not -1 <= temporal_correlation <= 1):
        raise HTTPException(422, "Temporal correlation must be between -1 and 1.")
    base_by_tree = {e["tree_id"]: e for e in baseline.snapshot["estimates"]}
    pool = baseline.snapshot["model"]["pool"]
    candidates = active_approved(db, site_id, survey_id, pool=pool)
    base_records = {e.id:e for e in db.scalars(select(CarbonEstimate).where(CarbonEstimate.id.in_([e['id'] for e in base_by_tree.values()])))}
    context = stale_context(db, [*candidates, *base_records.values()])
    current_by_tree = {}
    for estimate in candidates:
        current_by_tree.setdefault(estimate.tree_id, []).append(estimate)
    all_trees = {t.id: t for t in db.scalars(select(Tree).where(Tree.site_id == site_id))}
    selected = set(selected_tree_ids) if selected_tree_ids is not None else None
    rows, excluded = [], []
    for tree_id in sorted(set(base_by_tree) | set(current_by_tree)):
        if selected is not None and tree_id not in selected:
            continue
        base = base_by_tree.get(tree_id)
        tree = all_trees.get(tree_id)
        frozen_tree = (base or {}).get("provenance", {}).get("tree", {})
        longitude = frozen_tree.get("longitude", tree.longitude if tree else None)
        latitude = frozen_tree.get("latitude", tree.latitude if tree else None)
        if area and (longitude is None or latitude is None or not in_area(longitude, latitude, area)):
            continue
        tag = frozen_tree.get("tag", tree.tag if tree else tree_id)
        current_candidates = current_by_tree.get(tree_id, [])
        compatible = [e for e in current_candidates if base and e.model_id == base["model_id"] and e.units == base["units"]]
        current = max(compatible, key=lambda e: (e.created_at, e.id), default=None)
        reasons = []
        if base is None:
            reasons.append("No approved baseline estimate; new or unmatched tree, not a zero baseline.")
        elif not current_candidates:
            reasons.append("No approved current estimate in this pool; missing coverage, unreviewed results, or absent tree, not zero carbon.")
        elif current is None:
            reasons.append("Model versions or units differ. Recalculate both dates with one approved method before interpreting change.")
        if base:
            base_record = base_records.get(base["id"])
            if base_record and stale_reasons(db, base_record, context):
                reasons.append("The frozen baseline has subsequently corrected inputs; create a reviewed replacement baseline.")
        if current and stale_reasons(db, current, context):
            reasons.extend(stale_reasons(db, current, context))
        if current and base:
            baseline_mode = base["provenance"].get("historical_conditioning", {}).get("method", "unconditioned")
            current_mode = current.provenance.get("historical_conditioning", {}).get("method", "unconditioned")
            if baseline_mode != current_mode:
                reasons.append("Historical-conditioning methods differ; the stocks require method harmonization before change interpretation.")
        if reasons:
            excluded.append({"tree_id": tree_id, "tree_tag": tag, "reasons": reasons, "baseline_estimate_id": base["id"] if base else None,
                             "current_estimate_ids": [e.id for e in current_candidates]})
            continue
        if base["carbon_kg"] is None or current.carbon_kg is None:
            excluded.append({"tree_id": tree_id, "tree_tag": tag, "reasons": ["Carbon value is unavailable."]})
            continue
        delta = current.carbon_kg - base["carbon_kg"]
        sigma, bounds = None, None
        if temporal_correlation is not None and base["stddev_kg"] is not None and current.stddev_kg is not None:
            variance = base["stddev_kg"] ** 2 + current.stddev_kg ** 2 - 2 * temporal_correlation * base["stddev_kg"] * current.stddev_kg
            sigma = math.sqrt(max(0.0, variance))
            bounds = [delta - 1.96 * sigma, delta + 1.96 * sigma]
        rows.append({"tree_id": tree_id, "tree_tag": tag, "longitude": longitude, "latitude": latitude,
                     "pool": pool, "units": "kgC", "baseline_carbon_kg": base["carbon_kg"], "current_carbon_kg": current.carbon_kg,
                     "delta_kg": delta, "annualized_kg_per_year": delta / years, "delta_stddev_kg": sigma, "delta_interval_95_kg": bounds,
                     "change_distinguishable": None if bounds is None else not (bounds[0] <= 0 <= bounds[1]),
                     "baseline_estimate_id": base["id"], "current_estimate_id": current.id,
                     "model_id": current.model_id, "baseline": copy.deepcopy(base), "current": estimate_view(db, current, context)})
    baseline_stock = sum(r["baseline_carbon_kg"] for r in rows) if rows else None
    current_stock = sum(r["current_carbon_kg"] for r in rows) if rows else None
    total_delta = current_stock - baseline_stock if rows else None
    total_sd = math.sqrt(sum(r["delta_stddev_kg"] ** 2 for r in rows)) if rows and assume_tree_independence and all(r["delta_stddev_kg"] is not None for r in rows) else None
    total_interval = [total_delta - 1.96 * total_sd, total_delta + 1.96 * total_sd] if total_sd is not None else None
    uncertainty_reasons = []
    if temporal_correlation is None:
        uncertainty_reasons.append("Between-date covariance is unspecified; provide an explicit temporal correlation to calculate delta uncertainty.")
    if not assume_tree_independence:
        uncertainty_reasons.append("Between-tree covariance is unspecified; site-total uncertainty is unavailable without a justified aggregation assumption.")
    if any(r["baseline"]["stddev_kg"] is None or r["current"]["stddev_kg"] is None for r in rows):
        uncertainty_reasons.append("Some input estimates have no assessed standard deviation.")
    return {"site_id": site_id, "site": copy.deepcopy(baseline.snapshot["site"]), "baseline_id": baseline.id,
            "baseline_name": baseline.name, "baseline_version": baseline.version, "baseline_survey": copy.deepcopy(baseline.snapshot["survey"]),
            "current_survey": columns(survey), "interval_days": days, "interval_years": years,
            "scope": {"label": "Matched approved trees only; not a whole-site ecosystem carbon total", "pool": pool,
                      "boundary": copy.deepcopy(baseline.snapshot["site"].get("boundary")), "selected_tree_ids": list(selected) if selected is not None else None,
                      "selected_area": copy.deepcopy(area), "coverage_note": "Survey-specific spatial coverage is not inferred. Trees without compatible observations at both dates are excluded.",
                      "baseline_tree_count": len(base_by_tree), "current_approved_tree_count": len(current_by_tree), "eligible_tree_count": len(rows)},
            "summary": {"eligible_trees": len(rows), "excluded_trees": len(excluded), "baseline_carbon_kg": baseline_stock,
                        "current_carbon_kg": current_stock, "delta_kg": total_delta,
                        "annualized_kg_per_year": total_delta / years if total_delta is not None else None,
                        "delta_stddev_kg": total_sd, "delta_interval_95_kg": total_interval, "units": "kgC"},
            "uncertainty": {"status": "assessed_under_explicit_assumptions" if total_sd is not None else "not_fully_assessed",
                            "method": "Variance of a difference; 1.96-SD normal approximation, only if supplied errors support that approximation.",
                            "temporal_correlation": temporal_correlation, "assume_tree_independence": assume_tree_independence,
                            "reasons": uncertainty_reasons},
            "rows": rows, "excluded": excluded, "model": copy.deepcopy(baseline.snapshot["model"]),
            "is_demo": bool(baseline.is_demo or survey.is_demo or any(r["current"]["is_demo"] for r in rows)), "generated_at": now()}


def condition_estimate(db, payload, actor_id):
    measured = db.get(CarbonEstimate, payload.estimate_id)
    prior = db.get(CarbonEstimate, payload.prior_estimate_id)
    if not measured or not prior:
        raise HTTPException(404, "Both current and prior estimates must exist.")
    if (measured.site_id, measured.tree_id, measured.pool, measured.model_id) != (prior.site_id, prior.tree_id, prior.pool, prior.model_id):
        raise HTTPException(422, "Historical prior must refer to the same tree, carbon pool, and model version.")
    if prior.status != "approved" or stale_reasons(db, prior) or stale_reasons(db, measured):
        raise HTTPException(422, "Use an approved prior and resolve stale input observations first.")
    if measured.provenance.get("historical_conditioning"):
        raise HTTPException(422, "Use the original current estimate; do not condition the same measurement twice.")
    if not payload.assume_independent_measurement_prior:
        raise HTTPException(422, "This research method requires an explicitly justified independent measurement/prior error assumption. Supply a different method externally when errors are correlated.")
    if measured.stddev_kg is None or measured.stddev_kg <= 0 or prior.stddev_kg is None or measured.carbon_kg is None or prior.carbon_kg is None:
        raise HTTPException(422, "Historical conditioning needs numeric current/prior stocks and standard deviations; current SD must be positive.")
    previous_survey, current_survey = db.get(Survey, prior.survey_id), db.get(Survey, measured.survey_id)
    days, years = interval_years(previous_survey.acquired_at, current_survey.acquired_at)
    prior_variance = prior.stddev_kg ** 2 + payload.process_sd_kg_per_sqrt_year ** 2 * years
    if prior_variance <= 0:
        raise HTTPException(422, "The propagated prior variance must be positive.")
    current_variance = measured.stddev_kg ** 2
    posterior_variance = 1 / (1 / prior_variance + 1 / current_variance)
    posterior_mean = posterior_variance * (prior.carbon_kg / prior_variance + measured.carbon_kg / current_variance)
    estimate = CarbonEstimate(**{**columns(measured), "id": uid("estimate"), "run_id": None, "supersedes_id": measured.id,
        "carbon_kg": posterior_mean, "biomass_kg": None, "stddev_kg": math.sqrt(posterior_variance), "status": "draft",
        "created_by": actor_id, "created_at": now(), "reviewed_by": None, "reviewed_at": None, "review_reason": None})
    estimate.provenance = {**copy.deepcopy(measured.provenance), "historical_conditioning": {
        "method": "gaussian_prior_update_v1", "reference": payload.method_reference, "assumption_justification": payload.assumption_justification,
        "prior_estimate_id": prior.id, "current_unconditioned_estimate_id": measured.id, "interval_days": days,
        "process_sd_kg_per_sqrt_year": payload.process_sd_kg_per_sqrt_year, "prior_propagated_variance_kg2": prior_variance,
        "current_variance_kg2": current_variance, "posterior_variance_kg2": posterior_variance,
        "assume_independent_measurement_prior": True,
        "validation_notice": "Configurable research method: scalar Gaussian update with zero-drift random-walk prior. Scientific assumptions require field validation; this does not establish biological growth."}}
    estimate.uncertainty = {"status": "conditional_research_method", "stddev_kg": estimate.stddev_kg,
        "method": "gaussian_prior_update_v1", "inputs": copy.deepcopy(estimate.provenance["historical_conditioning"]),
        "covariance": "Posterior shares prior information; do not assume independence when comparing against that prior."}
    estimate.quality_flags = [*measured.quality_flags, {"code": "experimental_conditioning", "reason": "Researcher-configured historical update; requires validation and method harmonization before comparison."}]
    db.add(estimate)
    db.flush()
    return estimate
