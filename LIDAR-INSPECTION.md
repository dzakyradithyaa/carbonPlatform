# LiDAR 3D inspection

This document describes the current point-cloud inspection workflow, its data-handling boundaries, and the verification evidence recorded for the application.

## 1. Select a scan

Open **LiDAR 3D**, then choose the site and survey in the page header. The original Nyamplung demonstration site and its scans are separate from the imported Crop LAZ site. Confirm the selected site and survey before interpreting the visible point cloud or its linked inventory records.

The viewer supports CSV, LAS, and LAZ scan sources. Original source bytes are retained separately from normalized analysis coordinates and spatial-index assets. A scan in a local coordinate frame can be inspected locally, but must not be treated as geographically registered until a registration with appropriate evidence has been recorded.

## 2. Navigate and refine detail

### Adaptive detail

Adaptive detail is enabled by default. Zoom or pan, then pause briefly. The viewer requests a denser bounded sample for the visible footprint using the prepared spatial index. Refinement preserves the camera position and source-point annotation references. Turning adaptive detail off keeps the selected inspection region without triggering automatic refinements.

This is conservative visible-region sampling, not a full screen-space octree renderer. Wide or oblique views that still cover most of the scan may continue to use the overview sample.

### Select area

**Select area** allows a rectangular region to be drawn anywhere on the scan, even when no tree has been registered. **Top** provides the clearest footprint for this operation. The selection is a conservative XY bounding region that retains the complete vertical range; it is not an automated tree segmentation or crown delineation. Press **Escape** to cancel.

### Camera controls

- **Zoom + / Zoom −** and **Inspect view** provide a keyboard-accessible alternative to rectangle selection.
- **Overview**, or **Home** while the canvas has focus, restores the complete scan view and clears regional focus.
- Overview recovery does not reset class filters. Use **All classes** when every class should be visible again.

## 3. Classification and legend

**Classes & legend** provides fixed categorical colors, per-class visibility, and the **Ground only** and **Vegetation only** presets. Filtering is applied to the complete source or selected spatial region before point sampling. Therefore, class selection is not restricted to the points present in the initial overview sample.

Missing or invalid class values are shown in gray in classification mode and are included only when **All classes** is selected. An observed but unmapped class retains its original numeric code and receives a deterministic color. Class colors remain stable across pages, regions, and point budgets.

## 4. Point budgets, source preservation, and scale

The browser does not attempt to render every point in a large LAS/LAZ source simultaneously. The point budget bounds the preview response and display memory. The original source and complete normalized analysis remain unchanged by preview sampling, class filtering, or regional refinement.

The application uses a disk-backed octree of original point IDs for spatial preparation and refinement. It uses Three.js with the application's own index; it is not a Potree-format or COPC importer. Terrain normalization, canopy-height products, automated crown segmentation, and COPC conversion are outside the scope of the documented implementation batch.

### Recorded large-scan evidence

The live verification dated **27 September 2026** exercised:

- one imported real scan containing **39,116,261 points**;
- two demonstration scans containing **56,320 points each**;
- completed zoom refinement and regional requests;
- stable classification colors and expanded legend layout;
- no browser page errors during that targeted live check; and
- matching SHA-256 checksums for the original and normalized assets of all three scans.

This evidence demonstrates that the tested 39.1-million-point scan was handled by the recorded workflow. It is not a guarantee for every LAS/LAZ encoding, every hardware configuration, or a 90-million-point production dataset. A 90-million-point target still requires a representative end-to-end load and performance test on the intended server and workstation.

## 5. Acquisition dates

In **Survei & data**, an inspection survey may explicitly have an unknown acquisition date. Editing such a survey does not substitute the current date. For new drafts, the API accepts an omitted, null, or blank date. An explicit date patch may also set the value to null/blank; existing storage represents an unknown date as an empty string. An omitted date in a patch preserves the existing value.

Approval requires a valid acquisition date. To remove a date from an approved survey, first move the survey back to draft or perform both changes together where the workflow permits. Temporal comparisons continue to reject missing dates. The application cannot independently verify a user-supplied acquisition date; consult field logs rather than using upload time or file-creation time as a substitute.

## 6. Preview selection cache

Filtered preview selections cache only counts and budget-sized immutable source-ID arrays. The recorded cache policy is:

- maximum 8 entries and 32 MiB;
- expiry after 60 seconds;
- pages and color changes may reuse a cached selection; and
- source identity, file modification metadata, registration, region, classes, budget, and index identity distinguish cache entries.

Every request still performs authentication and site-access checks. Complete-source membership arrays, coordinates, and authorization results are not cached.

## 7. Verification commands

Run commands from the application directories:

```powershell
# Backend tests
cd backend
.venv\Scripts\python.exe -m pytest -q

# Frontend tests and production build
cd frontend
npm test
npm run build

# LiDAR browser tests
npm run test:e2e
```

The browser suite uses an isolated Chromium context, local Vite port `5188`, and mocked APIs. It checks camera refinement without reset loops, free selection and cancellation, class filtering, overview recovery, and keyboard inspection. Install the matching browser if needed:

```powershell
npx playwright install chromium
```

Optional live acceptance, when the local app is running on port `8000`:

```powershell
node scripts/verify-lidar-live.mjs
```

The live script uses the existing public demo account, reads the imported real scan and original demo scans, checks ground colors and completed zoom refinement, verifies that the expanded legend does not clip controls, and captures screenshots under `outputs/lidar-overview/`. It does not edit scan or survey records.

## 8. Known limitations and interpretation

- The point preview budget is a rendering constraint, not the total number of points retained in the source.
- Spatial selection is a conservative bounding-region query, not semantic tree segmentation.
- A proximity candidate is not a confirmed tree link; review and versioned evidence are required.
- A local scan does not acquire map coordinates without a supported registration.
- The 39,116,261-point live check does not establish a p95 latency guarantee or 90-million-point acceptance.
- Browser results are limited to the documented LiDAR tests; they do not establish general mobile, accessibility, or full-application acceptance.

For API route details, see [API extensions](API-EXTENSIONS.md). For the broader project verification record, see [Verification](VERIFICATION.md).
