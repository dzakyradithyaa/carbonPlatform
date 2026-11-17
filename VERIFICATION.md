# Verification record — 10 September 2026

The application has been built and tested locally. This record distinguishes executed checks from acceptance that still requires external evidence.

## Executed checks

| Area | Evidence |
| --- | --- |
| Build | TypeScript project compilation and Vite production build passed. The running FastAPI server serves the generated HTML, JavaScript and CSS with HTTP 200. |
| Dependency audit | `npm audit --omit=dev` reported zero vulnerabilities in frontend production dependencies. |
| Blank map regression | The user's blank-map screenshot led to a reproduced CSS cascade failure: lazy-loaded MapLibre CSS replaced the drawing container's absolute positioning with relative positioning, leaving it without a height. The container now uses a more specific selector and explicit full width/height. Two DOM cascade tests pass with either stylesheet load order. This verifies the layout rule, not WebGL rendering. |
| Inventory and authorization | PostGIS-backed HTTP tests cover authentication, CSRF/origin rejection, role/site access, private photo access, dated geometry, immutable observation successors, spatial queries, import validation and all-or-nothing commits, idempotent retries, and CSV formula neutralization. |
| Concurrent edits | Two simultaneous corrections against the same revision result in exactly one successful save and one HTTP 409. |
| Scientific bookkeeping | Known synthetic stocks and changes match the equation; missing uncertainty stays unavailable; explicit variance assumptions match expected arithmetic; incompatible/stale inputs are excluded. Corrected survey dates invalidate dependent estimates. |
| Reports | PDF, CSV and GeoJSON downloads remain byte-identical after subsequent observation corrections. Empty selected scopes do not become zero-carbon reports. |
| External results and priors | Tests validate units, input provenance, import idempotency, Gaussian historical conditioning, and rejection of repeated conditioning or unsupported independence assumptions. |
| LiDAR | Actual LAS and LAZ bytes generated with laspy are imported, normalized and downloaded unchanged. Local scans cannot be positioned automatically. Registration tests cover known translation, original-source versioning, independent checkpoints, stale evidence, collinear controls, and invalid source point IDs. |
| Spatial preparation | Octree leaves contain every original point ID exactly once. Spatial selection under a rotated/translated frame matches a brute-force reference. A simulated processing failure can be retried without changing the source file. |
| Live worker | A queued job for the 56,320-point demonstration scan completed through the running app, producing 9 octree nodes. |
| Backup and restore | `20260910T082112Z-9f9dd861` restored into a new temporary database: 23 tables, 637 records, 23 files checked. PostGIS, table counts, checksums, and scan-path relocation passed. Live data was not replaced. |

The test suite contains 14 tests: core (4), carbon (4), LiDAR (3 including LAS/LAZ parametrization), processing (2), and scale (1). The core/LiDAR/processing suite and the subsequently changed carbon tests have passed. There are two deprecation notices from installed test-client dependencies; they do not indicate failed application checks.

## Synthetic scale measurement

Measured using FastAPI TestClient against Docker PostgreSQL 17/PostGIS on this Windows development machine, with 10,000 synthetic trees, observations, and estimates. This measures database access, server processing, serialization, and the in-process HTTP adapter. It excludes browser rendering and network latency. Fixture estimate provenance is deliberately small and does not represent every production dataset.

| Endpoint | Records | Elapsed | Database queries | Response size |
| --- | ---: | ---: | ---: | ---: |
| Survey inventory | 10,000 | 1.709 s | 10 | 8,028,071 bytes |
| Carbon estimates | 10,000 | 2.023 s | 9 | 7,236,671 bytes |

The regression test caps query counts to prevent one database query per tree. These are single-run observations, not a p95 service-level guarantee or proof of 10 simultaneous-user capacity.

## Unverified acceptance

- Browser interaction, screenshots, mobile layouts, keyboard/screen-reader checks, and WebGL behavior. Browser setup was retried in a clean session and failed before a connection with `Cannot redefine property: process`. No browser results are claimed.
- Target map, profile, save and 3D timings on the agreed device and network, with representative imagery, point counts and concurrent users.
- Independent accuracy of real coordinates, registration, tree matching, detection/classification, biomass/carbon models, and uncertainty calibration.
- P1/P2 executable research integration, actual pilot results, TKT evidence, HTTPS deployment, and recovery timing with the operational team.

The original acceptance requirements remain in [the implementation checklist](../IMPLEMENTATION.md) and [application plan](../PRIME-Step-App-Plan.md).
