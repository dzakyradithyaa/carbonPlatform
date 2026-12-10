# PRIME SteP

**A research-oriented workspace for tree inventories, field observations, LiDAR inspection, and traceable carbon assessment.**

PRIME SteP brings spatial inventory data, dated field measurements, point-cloud inspection, versioned carbon models, and reproducible reporting into one application. The interface is presented in Bahasa Indonesia. The platform supports research workflows; it does not replace field validation, scientific review, or model calibration.

> **Evidence and scope.** This repository documentation reflects the implementation and verification records supplied with the project. Test results are tied to the dates and environments stated in [Verification](VERIFICATION.md). Synthetic demonstration records must not be interpreted as field observations or validated Nyamplung parameters.

## At a glance

| Capability         | Implementation summary                                                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tree inventory     | Site- and survey-scoped tree records, map navigation, plot context, and review states.                                                            |
| Field observations | Dated, versioned measurements with correction history, review workflow, and private photo evidence.                                               |
| Survey data        | CSV/GeoJSON inventory import with preview and atomic commit validation.                                                                           |
| LiDAR inspection   | LAS/LAZ/CSV ingestion, source preservation, coordinate registration, octree preparation, bounded point-cloud preview, and inspection annotations. |
| Carbon assessment  | Versioned species-aware models, estimate provenance, review, baselines, compatible comparisons, and uncertainty bookkeeping.                      |
| Reporting          | Immutable PDF, CSV, and GeoJSON exports with input versions, coverage, exclusions, and assumptions.                                               |
| Field protocol     | Plot planning and AGB/SOC tally workflows for the documented TNTP 2026 protocol.                                                                  |

## Application screenshots

The repository upload contained Markdown files but no actual application screenshots. The image references below are prepared for four genuine UI captures; add the corresponding PNG files to `screenshots/`. Do not replace these with illustrative or generated mockups, because the images should document the running application.

<table>
  <tr>
    <td align="center" width="50%">
      <img src="screenshots/01-tree-inventory.png" alt="Tree inventory map and plot context" width="100%" height="250" style="height:250px; width:100%; object-fit:contain;" />
      <br /><sub><strong>01 · Tree inventory</strong></sub>
    </td>
    <td align="center" width="50%">
      <img src="screenshots/02-lidar-3d.png" alt="LiDAR 3D point-cloud inspection" width="100%" height="250" style="height:250px; width:100%; object-fit:contain;" />
      <br /><sub><strong>02 · LiDAR 3D inspection</strong></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="screenshots/03-carbon-analysis.png" alt="Carbon analysis and estimate page" width="100%" height="250" style="height:250px; width:100%; object-fit:contain;" />
      <br /><sub><strong>03 · Carbon analysis</strong></sub>
    </td>
    <td align="center" width="50%">
      <img src="screenshots/mobile-view.png" alt="Survey and field-data workspace in mobile view" width="100%" height="250" style="height:250px; width:100%; object-fit:contain;" />
      <br /><sub><strong>04 · Mobile view</strong></sub>
    </td>
  </tr>
</table>

**Recommended captures:** the tree inventory map, LiDAR 3D viewer with its class legend, carbon estimate/review page, and survey/field-data page. Capture the application at a consistent desktop viewport, hide personal or sensitive information, and use representative data whose synthetic or field status is clear.

## Core workflows

1. **Tree inventory and mapping.** Select a site and survey, inspect tree locations and plot context, and use the map tools to add trees, correct positions, or digitize crowns. Trees with overlapping locations can be selected individually.
2. **Field observations.** Record DBH, height, measurement method, condition, and reasons for missing measurements. A correction creates a successor observation and preserves the preceding revision. Observations can be submitted, approved, or returned for changes. Photo evidence is private.
3. **Survey and data management.** Create surveys and manage acquisition dates. Import inventory CSV or GeoJSON through a preview workflow. A batch containing an invalid row is not committed; idempotent retries do not duplicate the same import. Existing tree tags are rejected by bulk inventory import so historical observations are not silently overwritten.
4. **LiDAR 3D inspection.** Import XYZ CSV, LAS, or LAZ with explicit units and coordinate state. Local scans may be inspected before georeferencing, but are not assigned map coordinates by assumption. Register a transform using control points and, where available, independent checkpoints. Prepare the durable octree index before spatial refinement. Inspect source point IDs, annotations, and tree links. See [LiDAR inspection](LIDAR-INSPECTION.md).
5. **Carbon analysis.** Register and review versioned models with explicit species applicability, units, pool, and references. Calculate or import outputs, inspect their provenance, and review estimates. Freeze approved baselines before comparing compatible later surveys. Missing measurements, incompatible inputs, or unavailable uncertainty are not converted into zero values.
6. **Reporting.** Freeze compatible results into immutable reports and export PDF, CSV, or GeoJSON. A report retains the input versions, coverage, exclusions, and assumptions used at creation time.
7. **Field protocol.** The documented workflow facilitates the _Protokol Survei Karbon TNTP 2026_. It supports editable plot plans and AGB/SOC tally sheets. Biomass calculation still requires an applicable approved allometric model in **Analisis karbon**.

## Quick start on Windows

### Requirements

- Docker Desktop running with Linux containers.
- Node.js 22.12 or later (the supplied record notes testing with Node 24).
- Python 3.13 or later and `uv`.
- Available local ports: `8000` for the application, `5173` for Vite development, and `54329` for the bundled database.

### Install and launch

Run from the project application directory:

```powershell
.\Start-App.ps1 -Install
```

Open **http://127.0.0.1:8000**. The launcher installs locked dependencies, starts PostGIS, builds the frontend, applies database migrations, and starts the application. For later runs, use:

```powershell
.\Start-App.ps1
```

Stop the foreground application with `Ctrl+C`. The database remains in its Docker volume. If port `8000` is already occupied by an existing application instance, use that instance or stop it before starting another; the launcher does not terminate arbitrary processes.

### Demonstration environment

Use **Buka ruang demonstrasi** for the local demonstration flow. Seeded accounts and sample records are for local evaluation only. Do not rely on demonstration credentials or seeded data in a shared or production deployment. The seeded site includes synthetic trees, surveys, scans, a demonstration equation, and a frozen baseline; these records are not field findings and do not constitute a validated Nyamplung model.

## Data formats and coordinate handling

### Tree inventory

Minimum CSV columns:

```csv
tag,longitude,latitude,plot,dbh_cm,height_m,condition,measurement_method
NY-0101,110.285,-7.885,A,24.5,9.2,alive,diameter_tape_and_hypsometer
```

Additional supported fields include `species`, `location_source`, `position_accuracy_m`, `notes`, `observed_at`, and `missing_reason`. Dates use ISO format. GeoJSON imports use a FeatureCollection of WGS84 Points with corresponding properties. Bulk inventory imports add new trees; existing tags are deliberately rejected to protect historical observation records.

### Field tally sheets

AGB and SOC tally sheets accept comma-, semicolon-, or tab-separated CSV files and decimal commas. AGB fields include species, DBH or circumference, local plot coordinates, height, method, condition, and notes. When circumference `K` is supplied in centimetres, DBH is derived as `K / π`. SOC fields include sample/photo identifiers, soil type, depth interval, bulk density, organic carbon, texture fractions, and ash content. English field names are also accepted. Templates are available from the import dialog. A sheet with any invalid row is not saved.

For the documented nested-plot protocol, AGB rows are checked against the supplied plot design: DBH ≥ 20 cm within 20 × 20 m, and DBH ≥ 30 cm in the optional 20 × 50 m extension. SOC stock per layer is derived only when all required inputs are present. Plot summaries report stems/ha and basal area/ha with the documented expansion factors; biomass still requires an approved applicable model.

### LiDAR point clouds

The ingestion API supports CSV, LAS, and LAZ. LiDAR CSV requires `x,y,z`; optional fields include `red`, `green`, `blue`, `intensity`, `classification`, `return_number`, and `height_above_ground`. Alternate field names can be mapped with `axis_map`.

Preserve the original source file. Use `coordinate_state=local` and no CRS when the scan is still in a local coordinate frame. Referenced scans require a projected CRS and units consistent with the source coordinates. EPSG:32749 is appropriate only when the source is actually in WGS 84 / UTM zone 49S; it is not a default CRS for all Indonesian data.

Registration uses a row-major 4 × 4 matrix:

\[
\mathbf{x}_{target} = \mathbf{M}\,\mathbf{x}_{source,metric}
\]

Each registration version is evaluated against the original normalized source rather than composing transformations cumulatively. Declare whether uploaded coordinates already include an external transform. Apply a required global shift exactly once. Control-point residuals and independent-checkpoint residuals are reported separately. A local scan is never assigned a geographic position by inference.

### Point-cloud scale and rendering

Original LAS/LAZ bytes and normalized float64 coordinates are preserved. The browser displays a bounded sample (documented up to 500,000 points) rather than attempting to render every source point at once. Spatial refinement queries the disk-backed octree using original point IDs. The renderer uses Three.js with the application's own index; it is not a Potree-format or COPC importer.

The preview budget is a **display and response-memory control**, not a statement that the source scan is limited to that many points. A real 39,116,261-point scan was included in the LiDAR live verification dated 27 September 2026. Processing and rendering performance for larger scans, including a 90-million-point target, still requires acceptance testing on the intended hardware and representative data.

## Development and verification

### Run services separately

Start PostGIS:

```powershell
docker compose up -d --wait
```

Start the backend in one terminal:

```powershell
cd backend
.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Start the frontend in another terminal:

```powershell
cd frontend
npm ci
npm run dev
```

The Vite development server is available at **http://127.0.0.1:5173** and proxies `/api` to the backend. Production assets are served by FastAPI on port `8000`. Restart FastAPI after the first frontend production build so its static asset mount is registered.

### Test commands

```powershell
# Backend
cd backend
.venv\Scripts\python.exe -m pytest -q

# Frontend
cd ..\frontend
npm test
npm run build
npm audit
```

Integration tests use disposable PostGIS schemas and temporary assets. They should not run against production records or asset directories. `TEST_DATABASE_URL` can point to a separate PostGIS database with schema-creation permission. API schemas are generated by FastAPI and are available at **http://127.0.0.1:8000/docs** and **/openapi.json**.

For the LiDAR browser suite, see [LiDAR inspection](LIDAR-INSPECTION.md) for the Playwright command, browser setup, and the scope of the recorded live acceptance check.

## Configuration and deployment boundary

Copy `.env.example` to `.env` and configure it before launching. The launcher reads this file; direct Python commands use environment variables. With the launcher, `ASSET_DIR=./data/assets` resolves from the backend directory. Photos, original scans, normalized points, and spatial indexes are stored beneath the configured asset directory.

For a new database without demonstration records, set `DEMO_SEED=false` or pass `-NoDemo`. This prevents seeding; it does not remove records already present. Create the first administrator interactively:

```powershell
cd backend
$env:DEMO_SEED = 'false'
.venv\Scripts\python.exe manage.py create-admin --email researcher@example.org --name 'Project administrator'
```

The password is requested without echo. Session cookies are HttpOnly; site membership is checked for reads, mutations, and private downloads. Surveyors cannot approve research outputs.

The bundled settings and seeded accounts are for localhost use. Before shared deployment, use a fresh project database and credentials, enable HTTPS and `COOKIE_SECURE=true`, set exact HTTPS origins in `ALLOWED_ORIGINS`, and deploy behind a correctly configured reverse proxy. The supplied evidence does not claim a public production deployment.

## Backup and recovery

For the bundled Docker/PostGIS setup, run from `backend`:

```powershell
.venv\Scripts\python.exe manage.py backup
.venv\Scripts\python.exe manage.py verify-restore '../backups/<backup-directory>'
```

A backup contains a PostgreSQL custom-format dump, referenced immutable assets, SHA-256 checksums, and table counts from the same exported database snapshot. Verification restores into a new temporary database, checks counts and PostGIS, verifies assets, exercises scan-path relocation, and removes only that temporary database. It does not restore over the live database.

For recovery on another host, restore the dump into a new database, copy the backup's `assets` directory to the configured asset root, and relocate `lidar_scans.raw_path` and `analysis_path` according to the manifest's `source_asset_dir`. Attachment paths and index directories are relative. Verify the recovered instance before switching users to it. Backups can contain confidential field records and session data; store them in controlled project storage.

## Scientific interpretation and limitations

- Model registration and approval capture a researcher's review; they do not independently validate an allometric equation or its applicability to a species/site.
- Carbon change is calculated only for compatible approved tree pairs. Missing measurements or coverage are not interpreted as zero carbon.
- Uncertainty remains unavailable until the required standard deviations and covariance assumptions are supplied and justified.
- The configurable Gaussian historical-prior operation is a statistical conditioning workflow, not a validated Nyamplung growth model.
- Identity matching, raw-sensor classification, independent georeferencing accuracy, and scientific calibration remain responsibilities of the relevant research workflow.
- Automated crown segmentation, canopy-height products, terrain normalization, and COPC conversion are not claimed as completed capabilities in the supplied LiDAR inspection record.

See [API extensions](API-EXTENSIONS.md), [LiDAR inspection](LIDAR-INSPECTION.md), and [Verification](VERIFICATION.md) for endpoint contracts, operating details, and dated evidence. Remaining research and operational dependencies are tracked in [the implementation checklist](../IMPLEMENTATION.md).
