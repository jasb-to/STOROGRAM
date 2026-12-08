# STOROGRAM local photo engine

## Install

Use a virtual environment, then install the engine dependencies:

```bash
python -m venv .venv
# macOS / Linux
source .venv/bin/activate
# Windows PowerShell
# .venv\Scripts\Activate.ps1

python -m pip install -r engine/requirements.txt
```

## Run

```bash
python engine/engine.py "/absolute/path/to/photo-folder"
```

The engine writes `sort_plan.json` into the current working directory. Override the output path with `--output`.

## Tauri integration

The process writes newline-delimited JSON events to stdout. Read stdout line-by-line and parse each line as JSON. Event types are:

- `start`: total discovered image files
- `progress`: analysed count, success/failure counts and percentage
- `complete`: output path and final counts

Human-readable warnings go to stderr. Exit codes: 0 success, 1 fatal processing/output error, 2 invalid invocation or missing required Python packages, 130 interrupted.

## What it does

- Recursively scans JPG/JPEG, PNG, HEIC and HEIF files.
- Calculates streaming MD5 hashes and pHash values.
- Groups exact and perceptual duplicates (default pHash Hamming distance 4), retaining the highest-resolution member outside the duplicates list.
- Flags likely screenshots using known screen dimensions, filename hints and EXIF software/description hints.
- Extracts DateTimeOriginal (then other EXIF date fields); falls back to filesystem birth time where available, otherwise ctime.
- Selects the sharpest image in each consecutive burst whose adjacent capture times are no more than two seconds apart.
- Writes a non-destructive JSON plan. No source photo is moved, changed or deleted.

## Important limitations before shipping

This is an initial analysis engine, not yet a complete production photo library pipeline. Filesystem ctime is not a true creation timestamp on Unix-like systems; when birth time is unavailable it is only a best-effort fallback. Screenshot dimensions and metadata are heuristics and will need tuning against real device samples. pHash distance is configurable and should be validated against a representative photo set. The burst algorithm groups consecutive captures with gaps <= 2 seconds.

Face detection / People grouping is intentionally not enabled in this phase: the requested output schema has no people bucket, and face recognition introduces additional native dependencies, model downloads and privacy/consent considerations. Add it as a separately testable stage once the People data model and on-device model packaging are specified.

For a strict offline release, bundle Python and all dependencies/models locally, avoid runtime downloads, and replace the demo's remote Unsplash/font assets in the frontend.
