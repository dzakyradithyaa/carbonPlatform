# PRIME SteP

A local web workspace for nyamplung tree inventories, dated observations, LiDAR inspection, and versioned carbon estimates. The interface is in Bahasa Indonesia. It implements the map and research workflows described in [the application plan](../PRIME-Step-App-Plan.md).

## Run on Windows

Requirements: Docker Desktop running with Linux containers, Node.js 22.12+ (tested with Node 24), Python 3.13+ and `uv`. The bundled database listens on localhost port 54329. Application ports are 8000 and, for development, 5173.

From this directory:

```powershell
.\Start-App.ps1 -Install
```

Open **http://127.0.0.1:8000**. The script installs locked dependencies, starts PostGIS, builds the frontend, migrates the schema, and starts the application. Later runs can use `.\Start-App.ps1`. Stop the foreground server with Ctrl+C; the database persists in its Docker volume.

If the server is already running on port 8000, use the existing app or stop that server before starting a second instance. The launcher does not terminate arbitrary processes.

## Demonstration accounts

Click **Buka ruang demonstrasi** to enter as a researcher. Demonstration accounts all use the password **`PrimeStep2026!`**:

| Account | Role |
| --- | --- |
| `demo@primestep.local` | Researcher: edit, calculate, review, report |
| `surveyor@primestep.local` | Surveyor: inventory and field observations |
| `viewer@primestep.local` | Viewer: read permitted site data |
| `admin@primestep.local` | Administrator: user and site management |

The seeded site has 64 synthetic trees, June and October 2026 surveys, two synthetic scans, a demonstration equation, and a frozen baseline. October is an illustrative survey date. None of these records are field findings or a validated nyamplung model.

## Main workflows

1. **Peta pohon:** select a site and survey, then click a tree or select it in the inventory table. Search and filter by plot, condition, or review state. Use the map tools to add a tree, correct its location, or draw its crown. Overlapping candidates can be selected individually.
2. **Pengukuran:** add one observation per tree and survey. Record DBH in centimetres, height in metres, measurement method, condition, and missing-measurement reasons. Correcting an existing observation creates a successor and preserves its predecessor. Submit, approve, or request changes. Photo evidence is stored privately.
3. **Data & survei:** create survey dates, import CSV/GeoJSON with a preview, and register processed HTTPS XYZ raster tiles. A batch with any invalid row cannot be committed. Repeating the same commit does not duplicate trees. Existing trees receive later measurements through their observation workflow.
4. **Ruang LiDAR:** import XYZ CSV, LAS or LAZ, specifying units and coordinate state. Local scans can be inspected before georeferencing. Register a transform with control points and optional independent checkpoints. Select **Siapkan indeks** to prepare a durable octree index; progress and failed-job retries appear beside the scan. Focus on a tree to refine its region using the index. Inspect original point IDs, save measurements/notes, and review tree links.
5. **Analisis karbon:** register and approve a model version, calculate or import outputs, inspect provenance, and review estimates. Freeze an approved baseline and compare against a later survey. External JSON estimate imports and a configurable Gaussian historical-prior workflow are available from **Hasil estimasi**.
6. **Laporan:** freeze compatible results and download PDF, CSV, or GeoJSON. Reports include input versions, coverage, exclusions, assumptions, and demonstration labels. Later edits cannot change a saved report.
7. **Protokol lapangan:** facilitates the *Protokol Survei Karbon TNTP 2026*. For the selected survey, **Terapkan templat** creates the protocol record (period, team, schedule, equipment checklist) and seven planned sample plots T1–T7 on field days 2–4 with UTM 49S coordinates. Every value can be edited, and plots can also be added manually. Each plot sheet records the GPS corner (WGS84 or UTM, or the device's GPS), x-axis compass bearing, measurers, date, soil type, and vegetation density. Two tally sheets accept manual row entry or a CSV import with preview:
   - **AGB:** species, DBH or circumference K (DBH = K/π), local x/y in metres, height and method. Rows are checked against the nested plot design: DBH ≥ 20 cm inside 20 × 20 m, and only DBH ≥ 30 cm in the optional 20 × 50 m extension. Each row becomes a tree positioned from the plot corner and a draft observation, so review, map, carbon, and report workflows apply unchanged. Entering an existing tag remeasures that tree in a later survey.
   - **SOC:** sample and photo codes, soil type, depth interval, and later laboratory BD, organic C, texture, and ash content. SOC stock per layer (Mg C/ha = BD × thickness cm × C-organik %) is derived only when all inputs exist.

   Corrections require a reason and keep the previous values. Plot summaries report stems/ha and basal area/ha with nested-plot expansion factors; biomass itself still requires an approved allometric model in **Analisis karbon**.

Carbon change is calculated only for compatible approved tree pairs. Missing measurements or coverage are never treated as zero carbon. Uncertainty remains unavailable until required standard deviations and covariance assumptions are supplied. Model approval records a researcher's acceptance; it does not establish independent scientific validation.

## File formats and coordinates

Inventory CSV minimum columns:

```csv
tag,longitude,latitude,plot,dbh_cm,height_m,condition,measurement_method
NY-0101,110.285,-7.885,A,24.5,9.2,alive,diameter_tape_and_hypsometer
```

Additional supported columns include `species`, `location_source`, `position_accuracy_m`, `notes`, `observed_at`, and `missing_reason`. Dates use ISO format. GeoJSON inventory imports use a FeatureCollection of WGS84 Points and the same properties. Inventory imports currently add new trees; they deliberately reject existing tags so historical observations cannot be overwritten by a bulk upload.

Field tally CSVs (one file per plot) accept comma, semicolon, or tab separators and decimal commas. AGB columns: `No, Tag, Nama Jenis, DBH (cm)` or `Keliling (cm), x, y, Tinggi, Metode Tinggi, Kondisi, Catatan`. SOC columns: `No, Kode Sampel, Kode Foto, Jenis Tanah, Kedalaman Atas (cm), Kedalaman Bawah (cm), Nilai BD, Nilai OC, Pasir, Debu, Liat, Kadar Abu, Catatan`. English names such as `species`, `dbh_cm`, `x_m`, or `bulk_density_g_cm3` also work. Templates can be downloaded from the import dialog. A sheet with any invalid row saves nothing.

LiDAR CSV requires `x,y,z`. Optional columns: `red,green,blue,intensity,classification,return_number,height_above_ground`. The API supports alternate column names through `axis_map`. Preserve original bytes; use `coordinate_state=local` with an empty CRS until georeferencing is known. Referenced scans require a projected CRS and matching source units. EPSG:32749 is appropriate only when the actual dataset uses UTM zone 49S; it is the demo's CRS, not a universal default for Indonesia.

CloudCompare transforms use a row-major 4×4 matrix: `target = M × original_source_metric`. Every registration references the original metric source, never the previous transform. Declare whether the uploaded coordinates already include that transform. Global shift/scale fields record metadata; include a required shift exactly once in the exported coordinates or matrix. Control residuals and independent-checkpoint residuals are reported separately. Local scans never acquire a map position by assumption.

Raw LAS/LAZ and normalized float64 points are preserved. The browser renders a bounded sample of up to 500,000 points in pages. Spatial refinement uses a disk-backed octree of original point IDs. This implementation uses Three.js with its own index rather than Potree; it is not a Potree-format or COPC importer. Large-scan performance still requires measurement on the actual pilot dataset and hardware.

## Development and tests

```powershell
docker compose up -d --wait
cd backend
.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

In another terminal:

```powershell
cd frontend
npm ci
npm run dev
```

The development frontend at http://127.0.0.1:5173 proxies `/api` to the backend. The production build is served by FastAPI on port 8000. Restart FastAPI after the first frontend build so its static-assets mount is registered.

```powershell
cd backend
.venv\Scripts\python.exe -m pytest -q
cd ../frontend
npm test
npm run build
npm audit
```

Integration tests create temporary PostGIS schemas named `primestep_test_<random>`, exercise real HTTP routes, and drop only those schemas. They never run the demonstration seeder or alter production records/assets. `TEST_DATABASE_URL` can point at a separate PostGIS database with schema-creation permission. API documentation and complete request schemas are available at http://127.0.0.1:8000/docs.

## Configuration and real projects

Copy `.env.example` to `.env` and edit it before launching. The launcher reads this file; direct Python commands use environment variables. `ASSET_DIR=./data/assets` resolves from `backend` when using the launcher. All photos, original scans, normalized points, and spatial indexes belong to this asset directory.

For a new database without demonstration data, set `DEMO_SEED=false` or pass `-NoDemo`. This prevents seeding; it does not delete existing demonstration records. Bootstrap an administrator interactively:

```powershell
cd backend
$env:DEMO_SEED = 'false'
.venv\Scripts\python.exe manage.py create-admin --email researcher@example.org --name 'Project administrator'
```

The password is requested without echo and is never stored as plaintext. An administrator can create sites and users through the app. Site membership is checked on API reads, mutations, and private downloads. Sessions use HttpOnly cookies, CSRF validation, and origin checks. Surveyors cannot approve research outputs.

The bundled settings and known demo accounts are for localhost use. Before a shared deployment, use a fresh project database and credentials, HTTPS, `COOKIE_SECURE=true`, and exact HTTPS values in `ALLOWED_ORIGINS`; run behind an appropriately configured reverse proxy. No public deployment has been performed.

## Backup and recovery

For the bundled Docker/PostGIS setup, from `backend`:

```powershell
.venv\Scripts\python.exe manage.py backup
.venv\Scripts\python.exe manage.py verify-restore '../backups/<backup-directory>'
```

A backup includes a PostgreSQL custom-format dump, every referenced immutable asset, SHA-256 checksums, and table counts from the same exported database snapshot. Verification creates a new temporary database, restores the dump, verifies counts and PostGIS, checks assets, exercises scan-path relocation, and removes only that temporary database. It never restores over the live database. Backups can contain confidential field records and session data; keep them in the project's controlled storage.

For actual recovery onto another host, restore the dump to a new database, copy the backup's `assets` directory to the configured asset root, and relocate `lidar_scans.raw_path` and `analysis_path` from the manifest's `source_asset_dir` to the new root. Attachment paths and index directories are relative. Verify the recovered instance before switching users to it. The verification command performs and checks this relocation in its disposable database; live recovery remains an explicit operator action.

## Acceptance still requiring external evidence

- Visual and interaction testing in desktop and mobile browsers. The available browser connector currently fails during initialization; no screenshot-based verification is claimed.
- A representative LiDAR/orthomosaic dataset and control/checkpoint evidence; sensor-specific preparation and field registration accuracy.
- P1/P2 scientific pipeline outputs or executable modules, accepted biological model parameters, and the research protocol for uncertainty/historical conditioning.
- Independent field validation, TKT evidence, load measurements at the agreed scale, and operational recovery timing with the project's team.

These dependencies remain in [the implementation checklist](../IMPLEMENTATION.md). The application does not substitute synthetic results for unavailable scientific outputs.
