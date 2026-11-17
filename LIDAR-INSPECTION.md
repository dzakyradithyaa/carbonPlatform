# LiDAR inspection improvements

## Using the viewer

Open **LiDAR 3D** and choose the desired site and survey in the header. The original Nyamplung demonstration site and its scans remain separate from the imported Crop LAZ site.

- **Adaptive detail** is enabled by default. Zoom or pan, then pause briefly: the viewer requests a denser bounded sample of the visible footprint using the existing spatial index. It keeps the camera position and source-point annotation references. Switching it off retains the chosen inspection region without automatic refinements.
- **Select area** lets you drag a rectangle anywhere on the scan, without a registered tree. **Top** offers the clearest footprint. Selection is a conservative XY bounding region retaining the complete vertical range, not a tree segmentation. Escape cancels.
- **Zoom + / Zoom −** and **Inspect view** offer a keyboard-accessible alternative to rectangle dragging.
- **Overview** (or Home while the canvas has focus) restores the whole scan and clears regional focus. Class filters remain as selected; use **All classes** to restore them too.
- **Classes & legend** provides fixed categorical colors, per-class visibility, Ground only and Vegetation only presets. Filters operate before sampling, so selected classes are not limited to those visible in the initial overview. Missing/invalid class values appear gray in classification mode and are included only in All classes. An unmapped class retains its original code and a deterministic color.

The point budget still bounds display memory. The original source and complete normalized analysis remain unchanged. Visible-area refinement is conservative spatial sampling, not a full screen-space octree renderer. Wide or oblique views that still span most of the scan continue to use the overview sample.

## Unknown acquisition dates

In **Survei & data**, an inspection survey can explicitly have an unknown acquisition date. Editing it never substitutes today's date. The API accepts omitted/null/blank dates for new drafts, and null/blank on an explicit date patch; existing storage represents unknown dates as an empty string. An omitted date in a patch preserves the current value.

Approval requires a valid acquisition date. To withdraw a date from an approved survey, first or simultaneously move it back to draft. Temporal comparisons continue to reject missing dates. The application cannot independently verify a supplied date; check field logs rather than substituting upload/file-creation dates.

## Preview cache

Filtered preview selections cache only counts and budget-sized immutable source-ID arrays: at most 8 entries / 32 MiB, expiring after 60 seconds. Pages and color changes reuse this selection. Source identity, file modification metadata, registration, region, classes, budget and index identity separate cache entries. Every request still performs authentication and site access checks. No complete-source membership arrays, coordinates or authorization results are cached.

## Verification

- Backend: `cd app/backend` then `.venv/Scripts/python.exe -m pytest -q`. Integration fixtures use disposable PostGIS schemas and temporary assets, not production records.
- Frontend: `cd app/frontend` then `npm test` and `npm run build`.
- Browser: `npm run test:e2e`. Uses an isolated Chromium context, local Vite port 5188 and mocked APIs. Checks camera refinement without reset loops, free selection/cancellation, filtering, overview recovery and keyboard inspection. Install the matching browser with `npx playwright install chromium` if it is not already present.
- Optional live acceptance: `node scripts/verify-lidar-live.mjs` checks the local app on port 8000 using the existing public demo account. It reads the imported real scan and original demo scans, checks stable ground colors and completed zoom refinement, verifies the expanded legend does not clip controls, and captures screenshots under `outputs/lidar-overview/`. It does not edit scan/survey records.

Verified on 2026-09-27: 31 backend tests, 10 frontend tests and 3 browser tests passed; the production build passed. Live checks confirmed the 39,116,261-point real scan, both 56,320-point demo scans, unknown acquisition date, stable classification colors, regional requests and no browser page errors. Original and normalized assets for all three scans matched their stored SHA-256 checksums. The previous frontend build is archived under `app/backups/frontend-before-lidar-inspection-20260927-124734.zip`.

Terrain normalization, canopy-height products, automated crown segmentation and COPC conversion are not part of this first batch.
