# Verification record

This document consolidates the dated verification evidence supplied for PRIME SteP. It distinguishes automated checks that were executed from acceptance activities that still require independent or operational evidence. Results are observations from the stated test environments; they are not universal performance guarantees.

## Verification chronology

| Date              | Scope                                                                                                                                                                                                     | Recorded outcome                                                                                                                                                                             |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 10 September 2026 | Application build, security/inventory workflows, concurrency, scientific bookkeeping, reports, LiDAR import/registration, spatial preparation, worker execution, backup/restore, and synthetic scale test | The supplied verification record reports the checks described below.                                                                                                                         |
| 27 September 2026 | LiDAR inspection tests and live scan workflow                                                                                                                                                             | 31 backend tests, 10 frontend tests, and 3 browser tests passed; the production build passed. Live checks exercised the 39,116,261-point real scan and two 56,320-point demonstration scans. |

The two entries are separate dated checkpoints. Test counts are not added together because the records refer to different suites and later changes.

## 1. Executed checks recorded on 10 September 2026

| Area                        | Evidence recorded                                                                                                                                                                                                                                                                                                                                                |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build                       | TypeScript project compilation and Vite production build passed. The running FastAPI server served generated HTML, JavaScript, and CSS with HTTP 200.                                                                                                                                                                                                            |
| Dependency audit            | `npm audit --omit=dev` reported zero vulnerabilities in frontend production dependencies.                                                                                                                                                                                                                                                                        |
| Blank-map regression        | A CSS cascade issue was reproduced: lazy-loaded MapLibre CSS replaced the drawing container's absolute positioning with relative positioning, leaving it without height. A more specific selector and explicit full width/height were added. Two DOM cascade tests passed with either stylesheet load order. This verifies the layout rule, not WebGL rendering. |
| Inventory and authorization | PostGIS-backed HTTP tests covered authentication, CSRF/origin rejection, role/site access, private photo access, dated geometry, immutable observation successors, spatial queries, import validation and all-or-nothing commits, idempotent retries, and CSV formula neutralization.                                                                            |
| Concurrent edits            | Two simultaneous corrections against the same revision produced exactly one successful save and one HTTP 409 conflict.                                                                                                                                                                                                                                           |
| Scientific bookkeeping      | Known synthetic stocks and changes matched the tested equation. Missing uncertainty remained unavailable; explicit variance assumptions matched expected arithmetic; incompatible/stale inputs were excluded. Corrected survey dates invalidated dependent estimates.                                                                                            |
| Reports                     | PDF, CSV, and GeoJSON downloads remained byte-identical after subsequent observation corrections. Empty selected scopes did not become zero-carbon reports.                                                                                                                                                                                                      |
| External results and priors | Tests validated units, input provenance, import idempotency, Gaussian historical conditioning, and rejection of repeated conditioning or unsupported independence assumptions.                                                                                                                                                                                   |
| LiDAR                       | LAS and LAZ bytes generated with laspy were imported, normalized, and downloaded unchanged. Local scans could not be positioned automatically. Registration tests covered known translation, original-source versioning, independent checkpoints, stale evidence, collinear controls, and invalid source point IDs.                                              |
| Spatial preparation         | Octree leaves contained every original point ID exactly once. Spatial selection under a rotated/translated frame matched a brute-force reference. A simulated processing failure could be retried without changing the source file.                                                                                                                              |
| Live worker                 | A queued job for the 56,320-point demonstration scan completed through the running application and produced 9 octree nodes.                                                                                                                                                                                                                                      |
| Backup and restore          | Backup `20260910T082112Z-9f9dd861` was restored into a new temporary database. The check covered 23 tables, 637 records, and 23 files. PostGIS, table counts, checksums, and scan-path relocation passed. Live data was not replaced.                                                                                                                            |

The 10 September test suite was recorded as 14 tests: core (4), carbon (4), LiDAR (3 including LAS/LAZ parameterization), processing (2), and scale (1). The core/LiDAR/processing suite and subsequently changed carbon tests were reported as passing. Two deprecation notices came from installed test-client dependencies and were not test failures.

## 2. Synthetic scale measurement recorded on 10 September 2026

The measurements used FastAPI TestClient against Docker PostgreSQL 17/PostGIS on a Windows development machine, with 10,000 synthetic trees, observations, and estimates. They include database access, server processing, serialization, and the in-process HTTP adapter. They exclude browser rendering and network latency. Fixture estimate provenance was deliberately small and does not represent every production dataset.

| Endpoint         | Records | Elapsed | Database queries |   Response size |
| ---------------- | ------: | ------: | ---------------: | --------------: |
| Survey inventory |  10,000 | 1.709 s |               10 | 8,028,071 bytes |
| Carbon estimates |  10,000 | 2.023 s |                9 | 7,236,671 bytes |

The regression test caps query counts to prevent one database query per tree. These are single-run observations, not a p95 service-level guarantee and not proof of capacity for 10 simultaneous users.

## 3. LiDAR verification recorded on 27 September 2026

The later LiDAR inspection record reports:

- 31 backend tests passed;
- 10 frontend tests passed;
- 3 browser tests passed;
- the production build passed;
- live checks covered one 39,116,261-point real scan and two 56,320-point demonstration scans;
- unknown acquisition-date handling, stable classification colors, regional requests, and zoom refinement were exercised;
- no browser page errors were observed during that targeted live check; and
- original and normalized assets for the three scans matched their stored SHA-256 checksums.

The previous frontend build was archived as `app/backups/frontend-before-lidar-inspection-20260927-124734.zip`, according to the supplied LiDAR inspection record.

This is targeted evidence for the LiDAR workflow. It does not verify every application page, all browser/device combinations, mobile behavior, screen-reader support, or the performance of a 90-million-point scan.

## 4. Acceptance still requiring external evidence

The supplied records identify the following outstanding acceptance areas:

1. **General browser acceptance:** full application interaction, representative screenshots, mobile layouts, keyboard/screen-reader review, and WebGL behavior beyond the targeted LiDAR browser checks.
2. **Target-device performance:** map, profile, save, and 3D timings on the agreed device and network, with representative imagery, point counts, and concurrent users.
3. **Independent scientific accuracy:** real-coordinate accuracy, registration accuracy, tree matching, detection/classification, biomass/carbon model validity, and uncertainty calibration.
4. **Research integration:** executable P1/P2 research integration, actual pilot results, accepted model parameters, and TKT evidence.
5. **Operational deployment:** HTTPS deployment, operational-team recovery timing, and load acceptance at the agreed scale.

The application must not present synthetic results as field findings or claim independent scientific validation where it has not been performed. The original acceptance requirements remain in [the implementation checklist](../IMPLEMENTATION.md) and [the application plan](../PRIME-Step-App-Plan.md).

## 5. Reproduction guidance

Commands recorded in the project documentation:

```powershell
# Backend
cd backend
.venv\Scripts\python.exe -m pytest -q

# Frontend
cd ..\frontend
npm test
npm run build

# LiDAR browser suite
npm run test:e2e
```

For live LiDAR acceptance, start the local application on port `8000` and run:

```powershell
node scripts/verify-lidar-live.mjs
```

For detailed interaction semantics and limitations, see [LiDAR inspection](LIDAR-INSPECTION.md). For endpoint contracts, see [API extensions](API-EXTENSIONS.md). The current server's `/docs` and `/openapi.json` remain authoritative for exact API schemas.
