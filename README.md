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

The desktop app opens native folder pickers for a source photo folder and a backup destination. The Python engine copies supported photo formats into the backup destination without modifying the source, then analyses the backup. Incremental copies preserve relative folders, skip byte-identical existing files, and add a numbered filename rather than overwrite a different file. The Rust bridge saves the merged catalogue to `library.json` in Tauri AppData and restores it on launch. The frontend uses Tauri's `convertFileSrc` and a per-library asset-protocol allowlist to display only image paths present in the saved catalogue.

## Current integration boundary

- The Rust bridge currently invokes the system Python interpreter with `std::process::Command`. This is a development integration, not yet a packaged sidecar.
- The Python environment must have `engine/requirements.txt` installed, including send2trash. HEIC/HEIF support is optional via pillow-heif.
- The Python engine currently classifies photos by capture year, best burst shot, screenshots, and duplicates. It does not yet perform face recognition or populate a people category.
- The Sorting Theater is a visual preview and does not change files. Confirmed library actions move year-bucket photos to a selected destination or move identified duplicate copies to OS Trash; no permanent-delete operation is provided.
- Phase 6 adds a persistent home screen and local `library.json` catalogue. Returning from the library no longer discards the scan; the catalogue is loaded again when STOROGRAM launches. New scans merge bucket memberships by absolute file path. The saved backup destination is available in Settings.
- Folder import currently copies supported image files (`.jpg`, `.jpeg`, `.png`, `.heic`, `.heif`) only. Videos, direct iPhone/Android USB access, and automatic device detection are not included in this phase.
- Phase 5 file actions remain confirmation-based: year buckets can be moved into a user-selected destination, and duplicate copies are sent to the operating system Trash/Recycle Bin with send2trash. After successful actions, the updated plan is written back to `library.json`; there is no permanent-delete operation.

## Build

```bash
npm run tauri build
```

A production release still needs a bundled Python runtime/sidecar, engine resource packaging, and platform-specific validation. The current Vite/React frontend can also be built independently with `npm run build`.

## Privacy

Photo analysis runs locally and source photos are never modified by the engine. The current HTML shell still loads Nunito from Google Fonts; bundle the font locally before describing the entire application as fully offline.
