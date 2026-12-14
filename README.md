# STOROGRAM

A warm, privacy-first desktop photo organiser built with React, Vite, Tailwind CSS, Framer Motion, Tauri v2 and a local Python analysis engine.

## Desktop development setup

Install the platform prerequisites for Tauri v2, Node.js, Rust and Python 3. Then:

```bash
npm install
python3 -m venv .venv
source .venv/bin/activate
pip install -r engine/requirements.txt
npm run tauri dev
```

On Windows, activate the environment with `.venv\\Scripts\\activate`. If Python is not available as `python3` (or `python` on Windows), set `STOROGRAM_PYTHON` to the interpreter path before launching Tauri.

## How the library works

- Choose the folder containing the photos you want to organise, then choose a separate destination for the library copy.
- The engine copies supported image files into the destination and analyses those copies. It does not modify source photos during import.
- Incremental copies preserve relative folders, skip byte-identical existing files, and use a numbered filename rather than overwriting a different file.
- The Rust bridge saves the catalogue to `library.json` in Tauri AppData and restores it when the app launches.
- The frontend uses Tauri's asset protocol to display image paths recorded in the saved catalogue.
- The engine classifies photos by capture year, standout/best shots, screenshots and possible duplicates. It does not use face recognition or populate a people category.
- Manual Trip Folders can group selected library photos under the year most common among the selection. File-moving actions require confirmation and are recorded for undo.
- Confirmed duplicate cleanup sends selected duplicate copies to the operating system Trash/Recycle Bin. There is no permanent-delete operation.

## Phone photos

STOROGRAM v1 does not import directly over USB from iPhone or Android. First copy photos to a folder on the computer using the appropriate phone workflow (Image Capture or Photos on Mac; Apple Devices/Photos on Windows; USB File Transfer on Android; an MTP transfer app on Mac for Android). Then select that folder in STOROGRAM. DCIM may not contain photos saved by every app.

## Supported media

Folder import currently supports image files with these extensions: `.jpg`, `.jpeg`, `.png`, `.heic` and `.heif`. Video import is not included in v1. HEIC/HEIF support is packaged with the standalone engine via `pillow-heif`.

## Build and packaging

```bash
npm run build
npm run tauri build
```

The desktop CI workflow builds a standalone Python engine with PyInstaller, stages it as a Tauri resource, and builds native installers on macOS and Windows. The packaged application uses that bundled engine; the system-Python bridge is retained for development only. CI regression tests, engine smoke tests and installer builds run separately on both operating systems.

A successful CI build is not a substitute for installing and testing each installer on a real Mac and Windows PC.

## Privacy

Photo analysis runs locally. Import creates a separate library copy and leaves source photos untouched. The marketing website currently loads Nunito from Google Fonts; do not describe the website as fully self-contained or fully offline until that font is bundled locally.