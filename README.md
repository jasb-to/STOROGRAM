# STOROGRAM

A warm, privacy-first desktop photo organizer built with React, Vite, Tailwind CSS, Framer Motion, Tauri v2 and a local Python analysis engine.

## Desktop development setup

Install the platform prerequisites for Tauri v2, Node.js, Rust, and Python 3. Then:

```bash
npm install
python3 -m venv .venv
source .venv/bin/activate
pip install -r engine/requirements.txt
npm run tauri dev
```

On Windows, activate the environment with `.venv\\Scripts\\activate`. If Python is not available as `python3` (or `python` on Windows), set `STOROGRAM_PYTHON` to the interpreter path before launching Tauri.

The desktop app opens a native folder picker. The Rust command starts `engine/engine.py`, forwards its newline-delimited JSON stdout events to React as `progress_update`, reads the generated `sort_plan.json` from the app cache, and emits `analysis_complete`. The frontend uses Tauri's `convertFileSrc` and a per-analysis asset-protocol allowlist to display only image paths present in the result.

## Current integration boundary

- The Rust bridge currently invokes the system Python interpreter with `std::process::Command`. This is a development integration, not yet a packaged sidecar.
- The Python environment must have `engine/requirements.txt` installed, including send2trash. HEIC/HEIF support is optional via pillow-heif.
- The Python engine currently classifies photos by capture year, best burst shot, screenshots, and duplicates. It does not yet perform face recognition or populate a people category.
- The Sorting Theater is a visual preview and does not change files. Confirmed library actions move year-bucket photos to a selected destination or move identified duplicate copies to OS Trash; no permanent-delete operation is provided.
- The completion button opens the organised library. Phase 5 adds explicit confirmation-based file actions: year buckets can be moved into a user-selected destination, and duplicate copies are sent to the operating system Trash/Recycle Bin with send2trash. The Rust bridge forwards action progress and emits action_complete; the library refreshes its local paths after successful operations.

## Build

```bash
npm run tauri build
```

A production release still needs a bundled Python runtime/sidecar, engine resource packaging, and platform-specific validation. The current Vite/React frontend can also be built independently with `npm run build`.

## Privacy

Photo analysis runs locally and source photos are never modified by the engine. The current HTML shell still loads Nunito from Google Fonts; bundle the font locally before describing the entire application as fully offline.
