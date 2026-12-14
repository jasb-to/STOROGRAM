#!/usr/bin/env python3
"""
STOROGRAM local photo analysis and reviewed file-action engine.

Analysis mode is read-only and writes a JSON sorting plan. Separate, explicit
file-action mode can move year-bucket photos to a chosen destination or send
identified duplicate copies to the operating system Trash/Recycle Bin. It has
no permanent-delete operation.

Install:
    python -m pip install Pillow ImageHash send2trash
    python -m pip install pillow-heif       # optional HEIC/HEIF decoding

Run:
    python engine.py "/path/to/photos"
    python engine.py "/path/to/photos" --output ./sort_plan.json

Stdout is newline-delimited JSON so a Tauri sidecar can parse progress events:
    {"type":"progress","processed":100,"total":1500,"percent":6.67}
    {"type":"complete","output":"...","total_processed":1500}
Diagnostics and per-file warnings go to stderr.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import tempfile
import shutil
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Sequence, Tuple

try:
    from PIL import Image, ImageFilter, ImageStat, ImageOps, ExifTags, UnidentifiedImageError
    import imagehash
except ImportError as exc:
    print(
        "Missing dependency. Install with: python -m pip install Pillow ImageHash",
        file=sys.stderr,
    )
    raise SystemExit(2) from exc

SUPPORTED_EXTENSIONS = {".jpg", ".jpeg", ".png", ".heic", ".heif"}
EXIF_DATE_TAGS = (36867, 36868, 306)  # DateTimeOriginal, DateTimeDigitized, DateTime
PHASH_DISTANCE = 4
BURST_WINDOW_SECONDS = 2.0

# Common full-resolution and logical screenshot sizes (portrait and landscape).
# Detection also uses filename/EXIF hints; dimensions alone are intentionally
# conservative to avoid labelling ordinary photographs as screenshots.
SCREENSHOT_DIMENSIONS = {
    (1170, 2532), (2532, 1170), (1179, 2556), (2556, 1179),
    (1206, 2622), (2622, 1206), (1284, 2778), (2778, 1284),
    (1290, 2796), (2796, 1290), (1242, 2688), (2688, 1242),
    (1080, 2340), (2340, 1080), (1080, 2400), (2400, 1080),
    (1440, 3200), (3200, 1440), (1440, 3120), (3120, 1440),
    (720, 1280), (1280, 720), (750, 1334), (1334, 750),
    (828, 1792), (1792, 828), (1125, 2436), (2436, 1125),
    (1080, 1920), (1920, 1080),
}
SCREENSHOT_NAME_HINTS = ("screenshot", "screen shot", "screen_capture", "screen-capture")
SCREENSHOT_EXIF_HINTS = ("screenshot", "screen capture", "android", "ios screenshot")


@dataclass
class Photo:
    path: Path
    width: int
    height: int
    file_size: int
    md5: str
    phash: object
    captured_at: datetime
    date_source: str
    exif_date: Optional[datetime]
    sharpness: float
    is_screenshot: bool

    @property
    def resolution(self) -> int:
        return self.width * self.height


class BKTree:
    """Burkhard-Keller tree for finding perceptual hashes within a Hamming radius."""

    def __init__(self) -> None:
        self.root = None

    @staticmethod
    def _distance(left: object, right: object) -> int:
        return int(left - right)

    def add(self, value: object, index: int) -> None:
        if self.root is None:
            self.root = [value, [index], {}]
            return

        node = self.root
        while True:
            distance = self._distance(value, node[0])
            if distance == 0:
                node[1].append(index)
                return
            child = node[2].get(distance)
            if child is None:
                node[2][distance] = [value, [index], {}]
                return
            node = child

    def search(self, value: object, radius: int) -> List[int]:
        if self.root is None:
            return []
        matches: List[int] = []
        pending = [self.root]
        while pending:
            node = pending.pop()
            distance = self._distance(value, node[0])
            if distance <= radius:
                matches.extend(node[1])
            low, high = distance - radius, distance + radius
            for edge, child in node[2].items():
                if low <= edge <= high:
                    pending.append(child)
        return matches


def emit(event: dict) -> None:
    """Write one machine-readable event and flush for Tauri stdout readers."""
    print(json.dumps(event, separators=(",", ":"), ensure_ascii=False), flush=True)


def warn(message: str) -> None:
    print(f"[STOROGRAM] {message}", file=sys.stderr, flush=True)


def discover_images(root: Path) -> List[Path]:
    paths: List[Path] = []
    for current, dirs, files in os.walk(root, followlinks=False):
        # Avoid descending into symlinked directories.
        dirs[:] = sorted(d for d in dirs if not (Path(current) / d).is_symlink())
        for filename in files:
            path = Path(current) / filename
            if path.suffix.lower() in SUPPORTED_EXTENSIONS:
                paths.append(path)
    return sorted(paths, key=lambda p: str(p).casefold())


def md5_file(path: Path, chunk_size: int = 1024 * 1024) -> str:
    digest = hashlib.md5()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(chunk_size), b""):
            digest.update(chunk)
    return digest.hexdigest()


def parse_exif_datetime(value: object) -> Optional[datetime]:
    if not value:
        return None
    if isinstance(value, bytes):
        value = value.decode("utf-8", errors="ignore")
    text = str(value).strip()
    for fmt in ("%Y:%m:%d %H:%M:%S", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.strptime(text[:19], fmt)
        except ValueError:
            continue
    return None


def extract_exif_original_date(image: Image.Image) -> Optional[datetime]:
    """Return only EXIF DateTimeOriginal; never substitute a filesystem timestamp."""
    try:
        exif = image.getexif()
        value = parse_exif_datetime(exif.get(36867))
        if value:
            return value
        try:
            return parse_exif_datetime(exif.get_ifd(34665).get(36867))
        except (AttributeError, KeyError, TypeError, ValueError):
            return None
    except Exception:
        return None


def extract_capture_date(image: Image.Image, path: Path) -> Tuple[datetime, str]:
    try:
        exif = image.getexif()
        for tag in EXIF_DATE_TAGS:
            captured = parse_exif_datetime(exif.get(tag))
            if captured:
                return captured, "exif"

        # Some cameras store the original timestamp in the Exif IFD.
        try:
            exif_ifd = exif.get_ifd(34665)
            for tag in EXIF_DATE_TAGS:
                captured = parse_exif_datetime(exif_ifd.get(tag))
                if captured:
                    return captured, "exif"
        except (AttributeError, KeyError, TypeError, ValueError):
            pass
    except Exception:
        pass

    try:
        stat = path.stat()
        # st_birthtime is available on some platforms. st_ctime is only a
        # metadata-change time on Unix, so it is a documented portability fallback.
        timestamp = getattr(stat, "st_birthtime", None)
        if timestamp is None:
            timestamp = stat.st_ctime
        return datetime.fromtimestamp(timestamp), "filesystem"
    except (OSError, OverflowError, ValueError):
        return datetime.fromtimestamp(0), "unknown"


def get_exif_text(image: Image.Image) -> str:
    pieces: List[str] = []
    try:
        exif = image.getexif()
        for tag, value in exif.items():
            name = ExifTags.TAGS.get(tag, str(tag))
            if name.lower() in {"software", "imagedescription", "make", "model"}:
                pieces.append(str(value))
        try:
            ifd = exif.get_ifd(34665)
            pieces.extend(str(value) for value in ifd.values())
        except Exception:
            pass
    except Exception:
        pass
    return " ".join(pieces).lower()


def is_screenshot(path: Path, width: int, height: int, exif_text: str) -> bool:
    name = path.name.lower().replace("_", " ").replace("-", " ")
    if any(hint.replace("_", " ").replace("-", " ") in name for hint in SCREENSHOT_NAME_HINTS):
        return True
    if (width, height) in SCREENSHOT_DIMENSIONS:
        return True
    return any(hint in exif_text for hint in SCREENSHOT_EXIF_HINTS)


def calculate_sharpness(image: Image.Image) -> float:
    """Estimate detail using variance of Pillow's FIND_EDGES response."""
    sample = image.convert("L")
    sample.thumbnail((512, 512))
    edges = sample.filter(ImageFilter.FIND_EDGES)
    return float(ImageStat.Stat(edges).var[0])


def load_photo(path: Path) -> Photo:
    with Image.open(path) as image:
        image.load()
        width, height = image.size
        if width <= 0 or height <= 0:
            raise ValueError("image has invalid dimensions")

        exif_date = extract_exif_original_date(image)
        captured_at, date_source = extract_capture_date(image, path)
        exif_text = get_exif_text(image)
        screenshot = is_screenshot(path, width, height, exif_text)
        sharpness = calculate_sharpness(image)
        # pHash is computed from a copy to avoid changing the opened source image.
        perceptual_hash = imagehash.phash(image.convert("RGB"))
        file_size = path.stat().st_size

    return Photo(
        path=path,
        width=width,
        height=height,
        file_size=file_size,
        md5=md5_file(path),
        phash=perceptual_hash,
        captured_at=captured_at,
        date_source=date_source,
        exif_date=exif_date,
        sharpness=sharpness,
        is_screenshot=screenshot,
    )


def choose_duplicate_winner(group: Sequence[Photo]) -> Photo:
    # Prefer pixel resolution, then file size, then stable lexical path.
    return max(group, key=lambda p: (p.resolution, p.file_size, str(p.path).casefold()))


def find_duplicate_groups(photos: Sequence[Photo], distance: int) -> List[List[Photo]]:
    """Merge exact and near-duplicate relationships into connected components."""
    parent = list(range(len(photos)))
    rank = [0] * len(photos)

    def find(index: int) -> int:
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index

    def union(a: int, b: int) -> None:
        root_a, root_b = find(a), find(b)
        if root_a == root_b:
            return
        if rank[root_a] < rank[root_b]:
            root_a, root_b = root_b, root_a
        parent[root_b] = root_a
        if rank[root_a] == rank[root_b]:
            rank[root_a] += 1

    exact: Dict[str, int] = {}
    for index, photo in enumerate(photos):
        previous = exact.get(photo.md5)
        if previous is None:
            exact[photo.md5] = index
        else:
            union(index, previous)

    tree = BKTree()
    for index, photo in enumerate(photos):
        for candidate_index in tree.search(photo.phash, distance):
            union(index, candidate_index)
        tree.add(photo.phash, index)

    components: Dict[int, List[Photo]] = defaultdict(list)
    for index, photo in enumerate(photos):
        components[find(index)].append(photo)

    return [group for group in components.values() if len(group) > 1]


def select_best_burst_shots(photos: Sequence[Photo]) -> List[Photo]:
    """Select the sharpest frame from each consecutive <=2s burst of 2+ photos."""
    ordered = sorted(photos, key=lambda p: (p.captured_at, str(p.path).casefold()))
    selected: List[Photo] = []
    burst: List[Photo] = []

    def finish_burst() -> None:
        if len(burst) > 1:
            selected.append(max(burst, key=lambda p: (p.sharpness, p.resolution, str(p.path).casefold())))

    for photo in ordered:
        if burst and (photo.captured_at - burst[-1].captured_at).total_seconds() > BURST_WINDOW_SECONDS:
            finish_burst()
            burst = []
        burst.append(photo)
    finish_burst()
    return selected


def atomic_write_json(destination: Path, payload: dict) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    temp_name: Optional[str] = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=str(destination.parent),
            prefix=f".{destination.name}.",
            suffix=".tmp",
            delete=False,
        ) as handle:
            temp_name = handle.name
            json.dump(payload, handle, indent=2, ensure_ascii=False)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temp_name, destination)
    except Exception:
        if temp_name:
            try:
                os.unlink(temp_name)
            except OSError:
                pass
        raise


def build_sort_plan(root: Path, output: Path, phash_distance: int, progress_every: int) -> dict:
    paths = discover_images(root)
    total = len(paths)
    emit({"type": "start", "total": total, "root": str(root)})

    analysed: List[Photo] = []
    failed: List[dict] = []
    for index, path in enumerate(paths, start=1):
        try:
            analysed.append(load_photo(path))
        except (UnidentifiedImageError, OSError, ValueError, SyntaxError) as exc:
            failed.append({"path": str(path), "reason": str(exc)[:300]})
            warn(f"Skipping unreadable image {path}: {exc}")
        except Exception as exc:
            failed.append({"path": str(path), "reason": str(exc)[:300]})
            warn(f"Skipping {path} after unexpected image error: {exc}")

        if index % progress_every == 0 or index == total:
            emit({
                "type": "progress",
                "stage": "analysing",
                "processed": index,
                "total": total,
                "successful": len(analysed),
                "failed": len(failed),
                "percent": round((index / total) * 100, 2) if total else 100,
            })

    duplicate_groups = find_duplicate_groups(analysed, phash_distance)
    duplicate_paths: List[str] = []
    duplicate_ids = set()
    for group in duplicate_groups:
        winner = choose_duplicate_winner(group)
        for photo in group:
            if photo.path != winner.path:
                duplicate_paths.append(str(photo.path))
                duplicate_ids.add(str(photo.path))

    # Screenshot classification is applied after duplicate grouping so a
    # duplicate screenshot still appears in the duplicates bucket as well.
    screenshots = [
        str(photo.path) for photo in analysed
        if photo.is_screenshot and str(photo.path) not in duplicate_ids
    ]

    unknown_date = [
        str(photo.path) for photo in analysed
        if str(photo.path) not in duplicate_ids and not photo.is_screenshot and photo.date_source == "unknown"
    ]
    eligible_for_years = [
        photo for photo in analysed
        if str(photo.path) not in duplicate_ids and not photo.is_screenshot and photo.date_source != "unknown"
    ]
    years: Dict[str, List[str]] = defaultdict(list)
    for photo in sorted(eligible_for_years, key=lambda p: (p.captured_at, str(p.path).casefold())):
        years[str(photo.captured_at.year)].append(str(photo.path))

    best_shots = select_best_burst_shots(eligible_for_years)
    best_shot_paths = [str(photo.path) for photo in best_shots]

    photo_records = {
        str(photo.path): {
            "path": str(photo.path),
            "size_bytes": photo.file_size,
            "exif_date": photo.exif_date.strftime("%Y-%m-%dT%H:%M:%S") if photo.exif_date else None,
            "date_source": photo.date_source,
            "year": photo.captured_at.year,
            "sharpness": round(photo.sharpness, 4),
            "width": photo.width,
            "height": photo.height,
            "is_screenshot": photo.is_screenshot,
        }
        for photo in analysed
    }
    duplicate_identified_bytes = sum(
        photo.file_size for photo in analysed if str(photo.path) in duplicate_ids
    )

    return {
        "source_root": str(root.resolve()),
        "photo_records": photo_records,
        # Every discovered image is retained, including files analysis cannot decode.
        "all_photo_paths": [str(path) for path in paths],
        "duplicate_stats": {
            "groups_identified": len(duplicate_groups),
            "extra_copies_identified": len(duplicate_paths),
            "identified_bytes": duplicate_identified_bytes,
            "trashed_count": 0,
            "trashed_bytes": 0,
        },
        "total_processed": len(analysed),
        "total_found": total,
        "current_scan_total": total,
        "current_scan_processed": len(analysed),
        "failed_count": len(failed),
        "buckets": {
            "years": dict(sorted(years.items())),
            "best_shots": best_shot_paths,
            "duplicates": sorted(duplicate_paths, key=str.casefold),
            "screenshots": sorted(screenshots, key=str.casefold),
            "unknown_date": sorted(unknown_date, key=str.casefold),
        },
        "duplicate_groups": len(duplicate_groups),
        "analysis": {
            "phash_distance": phash_distance,
            "burst_window_seconds": BURST_WINDOW_SECONDS,
            "date_fallback": "filesystem birth time where available, otherwise ctime",
            "non_destructive": True,
        },
        "errors": failed,
    }


def collision_safe_path(directory: Path, source: Path) -> Path:
    """Return a destination that never overwrites an existing file."""
    candidate = directory / source.name
    if not candidate.exists() and not candidate.is_symlink():
        return candidate
    stem, suffix = source.stem, source.suffix
    index = 1
    while True:
        candidate = directory / f"{stem}_{index}{suffix}"
        if not candidate.exists() and not candidate.is_symlink():
            return candidate
        index += 1


def organize_backup_plan(plan_file: Path, plan: dict, destination_value: str) -> dict:
    """Organise every discovered image into exclusive folders without touching originals."""
    destination = Path(destination_value).expanduser().resolve(strict=True)
    if not destination.is_dir():
        raise ValueError("Choose an existing backup destination folder.")
    source_root_value = plan.get("source_root")
    if isinstance(source_root_value, str) and source_root_value:
        source_root = Path(source_root_value).expanduser().resolve(strict=True)
        saved_backup = (plan.get("_settings") or {}).get("backup_destination")
        if not saved_backup and (destination == source_root or destination.is_relative_to(source_root) or source_root.is_relative_to(destination)):
            raise ValueError("For safety, choose a separate backup destination. STOROGRAM will never organise files in the original source folder.")

    records = plan.get("photo_records") if isinstance(plan.get("photo_records"), dict) else {}
    buckets = plan.get("buckets") if isinstance(plan.get("buckets"), dict) else {}
    duplicate_paths = set(buckets.get("duplicates") or [])
    screenshot_paths = set(buckets.get("screenshots") or [])
    paths = plan.get("all_photo_paths")
    if not isinstance(paths, list):
        paths = list(records)
        for key in ("duplicates", "screenshots", "unknown_date", "best_shots"):
            paths.extend(buckets.get(key) if isinstance(buckets.get(key), list) else [])
        for year_paths in (buckets.get("years") or {}).values():
            if isinstance(year_paths, list):
                paths.extend(year_paths)
    paths = list(dict.fromkeys(path for path in paths if isinstance(path, str) and path))

    emit({"type": "start", "stage": "organize_backup", "total": len(paths)})
    mapping, moved_files, errors = {}, [], []
    copied = moved = skipped = failed = 0
    categories = {}

    for index, raw_path in enumerate(paths, start=1):
        try:
            unresolved_source = Path(raw_path).expanduser()
            if unresolved_source.is_symlink():
                raise ValueError("Symbolic-link sources are not organised.")
            source = unresolved_source.resolve(strict=True)
            if not source.is_file():
                raise ValueError("Photo is not a regular file.")
            record = records.get(raw_path, {})
            if raw_path in duplicate_paths:
                category = "Duplicates"
            elif raw_path in screenshot_paths or bool(record.get("is_screenshot")):
                category = "Screenshots"
            elif record.get("date_source") == "unknown" or not record.get("year"):
                category = "Unknown Date"
            else:
                year = str(record.get("year"))
                category = year if len(year) == 4 and year.isdigit() else "Unknown Date"

            category_root = destination / category
            if category_root.is_symlink():
                raise ValueError("A destination category folder is a symbolic link.")
            if source.is_relative_to(category_root.resolve(strict=False)):
                relative_parent = source.relative_to(category_root.resolve(strict=False)).parent
                target_dir = category_root / relative_parent
            else:
                target_dir = category_root
            current = destination
            for part in target_dir.relative_to(destination).parts:
                current = current / part
                if current.is_symlink():
                    raise ValueError("A destination subfolder is a symbolic link.")
            target_dir.mkdir(parents=True, exist_ok=True)
            if source.parent == target_dir.resolve():
                mapping[raw_path] = str(source)
                categories[raw_path] = category
                skipped += 1
            else:
                target = collision_safe_path(target_dir, source)
                if source.is_relative_to(destination):
                    shutil.move(str(source), str(target))
                    moved += 1
                    operation = "moved"
                else:
                    shutil.copy2(source, target)
                    copied += 1
                    operation = "copied"
                mapping[raw_path] = str(target)
                categories[raw_path] = category
                moved_files.append({"source": str(source), "destination": str(target),
                                    "category": category, "operation": operation})
        except Exception as exc:
            failed += 1
            if len(errors) < 500:
                errors.append({"path": raw_path, "reason": str(exc)[:300]})
        if index % 10 == 0 or index == len(paths):
            emit({"type": "progress", "stage": "organize_backup", "processed": index,
                  "total": len(paths), "copied": copied, "moved": moved,
                  "skipped": skipped, "failed": failed,
                  "percent": round(index / len(paths) * 100, 2) if paths else 100})

    def mapped(value):
        return mapping.get(value, value) if isinstance(value, str) else value

    years, duplicates, screenshots, unknown_date = defaultdict(list), [], [], []
    for old_path in paths:
        new_path = mapped(old_path)
        category = categories.get(old_path, "Unknown Date")
        if category == "Duplicates":
            duplicates.append(new_path)
        elif category == "Screenshots":
            screenshots.append(new_path)
        elif category == "Unknown Date":
            unknown_date.append(new_path)
        elif category:
            years[category].append(new_path)

    buckets["years"] = dict(sorted(years.items()))
    buckets["duplicates"] = duplicates
    buckets["screenshots"] = screenshots
    buckets["unknown_date"] = unknown_date
    buckets["best_shots"] = [mapped(path) for path in buckets.get("best_shots", []) if isinstance(path, str)]
    plan["all_photo_paths"] = [mapped(path) for path in paths]
    plan["photo_records"] = {mapped(path): {**record, "path": mapped(path)}
                             for path, record in records.items()}
    if isinstance(plan.get("errors"), list):
        for item in plan["errors"]:
            if isinstance(item, dict) and isinstance(item.get("path"), str):
                item["path"] = mapped(item["path"])
    plan["source_root"] = str(destination)
    library_meta = plan.get("_library") if isinstance(plan.get("_library"), dict) else {}
    source_roots = list(library_meta.get("source_roots", [])) if isinstance(library_meta.get("source_roots"), list) else []
    if str(destination) not in source_roots:
        source_roots.append(str(destination))
    plan["_library"] = {**library_meta, "source_roots": source_roots}
    plan["_settings"] = {**(plan.get("_settings") or {}), "backup_destination": str(destination)}
    plan["backup_organize_errors"] = errors
    atomic_write_json(plan_file, plan)

    summary = {"type": "complete", "action_type": "organize_backup", "stage": "organize_backup",
               "destination": str(destination), "total": len(paths), "copied": copied,
               "moved": moved, "skipped": skipped, "failed": failed,
               "moved_files": moved_files, "errors": errors, "organised": len(mapping)}
    emit(summary)
    return summary


def execute_sort_plan(plan_path: str, action_type: str, destination_base_dir: str, undo_log_path: Optional[str] = None, selected_paths: Optional[Sequence[str]] = None, trip_name: str = "") -> dict:
    """Execute only paths explicitly listed in a previously reviewed sort plan."""
    if action_type not in {"move_years", "organize_backup", "trash_duplicates", "move_selected_to_trip"}:
        raise ValueError(f"Unsupported action type: {action_type}")

    plan_file = Path(plan_path).expanduser().resolve(strict=True)
    if not plan_file.is_file():
        raise ValueError("The sort plan path is not a file.")
    with plan_file.open("r", encoding="utf-8") as handle:
        plan = json.load(handle)

    source_root_value = plan.get("source_root")
    if not isinstance(source_root_value, str) or not source_root_value:
        raise ValueError("Sort plan is missing its trusted source folder. Please scan the folder again.")
    source_root = Path(source_root_value).expanduser().resolve(strict=True)
    if not source_root.is_dir():
        raise ValueError("The original source folder is no longer available.")

    buckets = plan.get("buckets")
    if not isinstance(buckets, dict):
        raise ValueError("Sort plan is missing its buckets object.")

    if action_type == "organize_backup":
        return organize_backup_plan(plan_file, plan, destination_base_dir)

    if action_type == "move_years":
        years = buckets.get("years")
        if not isinstance(years, dict):
            raise ValueError("Sort plan does not contain valid year folders.")
        destination_root = Path(destination_base_dir).expanduser().resolve(strict=True)
        if not destination_root.is_dir():
            raise ValueError("The selected destination is not a folder.")
        if destination_root == source_root or destination_root.is_relative_to(source_root) or source_root.is_relative_to(destination_root):
            raise ValueError("Choose a destination folder separate from (and outside) the original photo folder.")
        destination_root.mkdir(parents=True, exist_ok=True)
        trusted_roots = [source_root]
        library_meta = plan.get("_library", {})
        if isinstance(library_meta, dict) and isinstance(library_meta.get("source_roots"), list):
            for root_value in library_meta["source_roots"]:
                if isinstance(root_value, str) and root_value:
                    try:
                        root_path = Path(root_value).expanduser().resolve(strict=True)
                        if root_path.is_dir() and root_path not in trusted_roots:
                            trusted_roots.append(root_path)
                    except OSError:
                        continue
        jobs = []
        for year, paths in sorted(years.items(), reverse=True):
            if not isinstance(year, str) or not (len(year) == 4 and year.isdigit()):
                raise ValueError(f"Invalid year folder name in sort plan: {year!r}")
            if not isinstance(paths, list):
                raise ValueError(f"Invalid photo list for year {year}.")
            for raw_path in paths:
                if isinstance(raw_path, str) and raw_path:
                    jobs.append((year, Path(raw_path).expanduser()))
        total = len(jobs)
        emit({"type": "start", "stage": "move_years", "total": total})
        moved = skipped = failed = 0
        moved_files = []
        errors = []
        undo_file = Path(undo_log_path).expanduser() if undo_log_path else plan_file.with_name("undo_log.json")
        # Keep earlier moves in the same undo chain. This matters when a user
        # creates a Trip Folder first and organises the year folders afterwards.
        if undo_file.is_file():
            try:
                with undo_file.open("r", encoding="utf-8") as handle:
                    existing_undo = json.load(handle)
                undo_entries = list(existing_undo.get("moves", [])) if isinstance(existing_undo.get("moves"), list) else []
                created_at = existing_undo.get("created_at") or datetime.now().isoformat()
            except Exception:
                raise ValueError("The existing undo history could not be read. No photos were moved.")
        else:
            undo_entries = []
            created_at = datetime.now().isoformat()
        atomic_write_json(undo_file, {"version": 1, "created_at": created_at, "moves": undo_entries})
        for index, (year, raw_source) in enumerate(jobs, start=1):
            try:
                if raw_source.is_symlink():
                    raise ValueError("Symbolic-link sources are not moved.")
                source = raw_source.resolve(strict=True)
                if not source.is_file():
                    raise ValueError("Source is not a regular file.")
                year_dir = destination_root / year
                if year_dir.is_symlink():
                    raise ValueError("Year destination is a symbolic link.")
                year_dir.mkdir(parents=True, exist_ok=True)
                if source.parent == year_dir.resolve():
                    skipped += 1
                else:
                    if not any(source.is_relative_to(root) for root in trusted_roots):
                        raise ValueError("Source path is outside the folders scanned into this library.")
                    source_year_dir = next((parent for parent in (source.parent, *source.parent.parents) if parent.name == year), None)
                    relative_path = source.relative_to(source_year_dir) if source_year_dir else Path(source.name)
                    target_dir = year_dir / relative_path.parent
                    target_dir.mkdir(parents=True, exist_ok=True)
                    target = collision_safe_path(target_dir, source)
                    undo_entries.append({"original_path": str(source), "moved_path": str(target)})
                    atomic_write_json(undo_file, {"version": 1, "created_at": created_at, "moves": undo_entries})
                    try:
                        shutil.move(str(source), str(target))
                    except Exception:
                        undo_entries.pop()
                        atomic_write_json(undo_file, {"version": 1, "created_at": created_at, "moves": undo_entries})
                        raise
                    moved_files.append({"source": str(source), "destination": str(target), "year": year})
                    moved += 1
            except FileNotFoundError:
                skipped += 1
            except Exception as exc:
                failed += 1
                if len(errors) < 100:
                    errors.append({"path": str(raw_source), "reason": str(exc)[:300]})
                warn(f"Could not move {raw_source}: {exc}")
            if index % 10 == 0 or index == total:
                emit({
                    "type": "progress", "stage": "move_years",
                    "processed": index, "total": total, "moved": moved,
                    "skipped": skipped, "failed": failed,
                    "percent": round(index / total * 100, 2) if total else 100,
                })
        if moved_files:
            path_mapping = {
                str(Path(item["source"]).expanduser().resolve(strict=False)): item["destination"]
                for item in moved_files
            }
            def mapped_path(raw_path):
                key = str(Path(raw_path).expanduser().resolve(strict=False))
                return path_mapping.get(key, raw_path)
            for year, paths in list(years.items()):
                years[year] = [mapped_path(path) for path in paths]
            for key in ("best_shots", "duplicates", "screenshots", "unknown_date"):
                if isinstance(buckets.get(key), list):
                    buckets[key] = [mapped_path(path) for path in buckets[key]]
            if isinstance(plan.get("all_photo_paths"), list):
                plan["all_photo_paths"] = [mapped_path(path) for path in plan["all_photo_paths"]]
            records = plan.get("photo_records", {})
            if isinstance(records, dict):
                remapped_records = {}
                for old_path, record in records.items():
                    new_path = mapped_path(old_path)
                    if isinstance(record, dict):
                        record["path"] = new_path
                    remapped_records[new_path] = record
                plan["photo_records"] = remapped_records
            atomic_write_json(plan_file, plan)
        summary = {"type": "complete", "action_type": action_type, "destination": str(destination_root),
                   "total": total, "moved": moved, "skipped": skipped, "failed": failed, "moved_files": moved_files, "undo_available": bool(moved_files), "errors": errors}
        emit(summary)
        return summary

    if action_type == "move_selected_to_trip":
        safe_name = trip_name.strip() if isinstance(trip_name, str) else ""
        invalid_chars = '<>:"/\\|?*'
        reserved_names = {"CON", "PRN", "AUX", "NUL", *(f"COM{i}" for i in range(1, 10)), *(f"LPT{i}" for i in range(1, 10))}
        if (not safe_name or len(safe_name) > 80 or safe_name in {".", ".."}
                or any(ch in invalid_chars or ord(ch) < 32 for ch in safe_name)
                or safe_name.endswith((".", " "))
                or safe_name.split(".")[0].upper() in reserved_names):
            raise ValueError("Enter a valid trip name (up to 80 characters; avoid / \\ : * ? \" < > |).")
        if not isinstance(selected_paths, (list, tuple)) or not selected_paths:
            raise ValueError("Select at least one photo to add to a trip.")
        years = buckets.get("years")
        if not isinstance(years, dict):
            raise ValueError("The library does not contain year folders.")
        allowed = {}
        for year, paths in years.items():
            if not isinstance(year, str) or not (len(year) == 4 and year.isdigit()) or not isinstance(paths, list):
                continue
            for path in paths:
                if isinstance(path, str):
                    allowed[path] = year
        records = plan.get("photo_records", {}) if isinstance(plan.get("photo_records"), dict) else {}
        unique_paths = list(dict.fromkeys(str(path) for path in selected_paths if isinstance(path, str) and path))
        if len(unique_paths) != len(selected_paths):
            raise ValueError("The selected photo list contains invalid entries.")
        resolved_jobs = []
        for raw_path in unique_paths:
            raw_source = Path(raw_path).expanduser()
            if raw_source.is_symlink() or raw_source.parent.is_symlink():
                raise ValueError("Symbolic-link photos cannot be moved into a trip.")
            try:
                source = raw_source.resolve(strict=True)
            except FileNotFoundError:
                raise ValueError(f"Selected photo is missing and cannot be moved: {raw_source.name}")
            if not source.is_file():
                raise ValueError("A selected library photo is no longer available as a regular file.")
            record = records.get(raw_path, {}) if isinstance(records, dict) else {}
            normalized_raw = str(raw_source.resolve(strict=False))
            year = allowed.get(raw_path)
            if not year:
                year = next((bucket_year for bucket_year, bucket_paths in years.items()
                             if isinstance(bucket_paths, list) and any(
                                 isinstance(item, str) and str(Path(item).expanduser().resolve(strict=False)) == normalized_raw
                                 for item in bucket_paths
                             )), None)
            if not year and isinstance(record, dict):
                candidate_year = str(record.get("year") or "")
                if len(candidate_year) == 4 and candidate_year.isdigit():
                    year = candidate_year
            if not year:
                year = next((parent.name for parent in (source.parent, *source.parent.parents)
                             if len(parent.name) == 4 and parent.name.isdigit()), None)
            if not year and isinstance(record, dict) and record.get("exif_date"):
                candidate_year = str(record.get("exif_date"))[:4]
                if len(candidate_year) == 4 and candidate_year.isdigit():
                    year = candidate_year
            if not year:
                year = str(datetime.fromtimestamp(source.stat().st_mtime).year)
            resolved_jobs.append((year, source))

        # All selected photos go into one trip folder under the year represented
        # most often in the selection. Ties prefer the most recent year.
        year_counts = defaultdict(int)
        for year, _source in resolved_jobs:
            year_counts[year] += 1
        destination_year = sorted(year_counts, key=lambda year: (-year_counts[year], -int(year)))[0]
        majority_source = next(source for year, source in resolved_jobs if year == destination_year)
        majority_year_dir = next(
            (parent for parent in (majority_source.parent, *majority_source.parent.parents)
             if parent.name == destination_year),
            source_root / destination_year,
        )
        jobs = [(destination_year, source) for _year, source in resolved_jobs]
        total = len(jobs)
        emit({"type": "start", "stage": "move_selected_to_trip", "total": total})
        moved = skipped = failed = 0
        moved_files, errors, undo_entries = [], [], []
        undo_file = Path(undo_log_path).expanduser() if undo_log_path else plan_file.with_name("undo_log.json")
        if undo_file.is_file():
            try:
                with undo_file.open("r", encoding="utf-8") as handle:
                    existing_undo = json.load(handle)
                undo_entries = list(existing_undo.get("moves", [])) if isinstance(existing_undo.get("moves"), list) else []
                created_at = existing_undo.get("created_at") or datetime.now().isoformat()
            except Exception:
                raise ValueError("The existing undo history could not be read. No photos were moved.")
        else:
            created_at = datetime.now().isoformat()

        for index, (year, source) in enumerate(jobs, start=1):
            try:
                year_dir = majority_year_dir
                if year_dir.is_symlink():
                    raise ValueError("The year folder is a symbolic link.")
                year_dir.mkdir(parents=True, exist_ok=True)
                trip_dir = year_dir / safe_name
                if trip_dir.is_symlink():
                    raise ValueError("The trip folder is a symbolic link.")
                trip_dir.mkdir(exist_ok=True)
                if source.parent == trip_dir:
                    skipped += 1
                    continue
                target = collision_safe_path(trip_dir, source)
                undo_entries.append({"original_path": str(source), "moved_path": str(target)})
                atomic_write_json(undo_file, {"version": 1, "created_at": created_at, "moves": undo_entries})
                try:
                    shutil.move(str(source), str(target))
                except Exception:
                    undo_entries.pop()
                    atomic_write_json(undo_file, {"version": 1, "created_at": created_at, "moves": undo_entries})
                    raise
                moved_files.append({"source": str(source), "destination": str(target), "year": year})
                moved += 1
            except FileNotFoundError:
                skipped += 1
            except Exception as exc:
                failed += 1
                if len(errors) < 100:
                    errors.append({"path": str(source), "reason": str(exc)[:300]})
                warn(f"Could not move photo into trip folder: {source}: {exc}")
            if index % 10 == 0 or index == total:
                emit({"type": "progress", "stage": "move_selected_to_trip", "processed": index,
                      "total": total, "moved": moved, "skipped": skipped, "failed": failed,
                      "percent": round(index / total * 100, 2) if total else 100})

        if moved_files:
            path_mapping = {
                str(Path(item["source"]).expanduser().resolve(strict=False)): item["destination"]
                for item in moved_files
            }
            selected_normalized = set(path_mapping)
            def trip_mapped_path(raw_path):
                key = str(Path(raw_path).expanduser().resolve(strict=False))
                return path_mapping.get(key, raw_path)
            for year, paths in list(years.items()):
                years[year] = [path for path in paths
                               if str(Path(path).expanduser().resolve(strict=False)) not in selected_normalized]
            years.setdefault(destination_year, [])
            years[destination_year] = list(dict.fromkeys(
                years[destination_year] + [item["destination"] for item in moved_files]
            ))
            for key in ("best_shots", "duplicates", "screenshots", "unknown_date"):
                if isinstance(buckets.get(key), list):
                    buckets[key] = [trip_mapped_path(path) for path in buckets[key]]
            if isinstance(plan.get("all_photo_paths"), list):
                plan["all_photo_paths"] = [trip_mapped_path(path) for path in plan["all_photo_paths"]]
            if isinstance(records, dict):
                remapped_records = {}
                for old_path, record in records.items():
                    new_path = trip_mapped_path(old_path)
                    if isinstance(record, dict):
                        record["path"] = new_path
                    remapped_records[new_path] = record
                plan["photo_records"] = remapped_records
            atomic_write_json(plan_file, plan)

        first_destination = str(Path(moved_files[0]["destination"]).parent) if moved_files else ""
        summary = {"type": "complete", "action_type": action_type, "destination": first_destination,
                   "destination_year": destination_year, "trip_name": safe_name, "total": total, "moved": moved, "skipped": skipped,
                   "failed": failed, "moved_files": moved_files, "undo_available": bool(undo_entries), "errors": errors}
        emit(summary)
        return summary

    duplicates = buckets.get("duplicates")
    if not isinstance(duplicates, list):
        raise ValueError("Sort plan does not contain a valid duplicates list.")
    try:
        from send2trash import send2trash
    except ImportError as exc:
        raise RuntimeError("Missing dependency. Install with: python -m pip install send2trash") from exc

    total = len(duplicates)
    emit({"type": "start", "stage": "trash_duplicates", "total": total})
    trashed = skipped = failed = 0
    errors = []
    trashed_paths = []
    seen = set()
    for index, raw_path in enumerate(duplicates, start=1):
        try:
            if not isinstance(raw_path, str) or not raw_path:
                raise ValueError("Invalid duplicate path in sort plan.")
            raw_source = Path(raw_path).expanduser()
            if raw_source.is_symlink():
                raise ValueError("Symbolic-link duplicates are not sent to Trash.")
            source = raw_source.resolve(strict=True)
            if str(source) in seen:
                skipped += 1
            elif not source.is_file():
                raise ValueError("Duplicate is not a regular file.")
            elif not source.is_relative_to(source_root):
                raise ValueError("Duplicate path is outside the original scanned folder.")
            else:
                seen.add(str(source))
                send2trash(str(source))
                trashed_paths.append(str(source))
                trashed += 1
        except FileNotFoundError:
            skipped += 1
        except Exception as exc:
            failed += 1
            if len(errors) < 100:
                errors.append({"path": str(raw_path), "reason": str(exc)[:300]})
            warn(f"Could not send duplicate to Trash: {raw_path}: {exc}")
        if index % 10 == 0 or index == total:
            emit({
                "type": "progress", "stage": "trash_duplicates",
                "processed": index, "total": total, "trashed": trashed,
                "skipped": skipped, "failed": failed,
                "percent": round(index / total * 100, 2) if total else 100,
            })
    records = plan.get("photo_records", {})
    trashed_bytes = sum(int(records.get(path, {}).get("size_bytes", 0) or 0) for path in trashed_paths) if isinstance(records, dict) else 0
    if trashed_paths:
        removed = set(trashed_paths)
        buckets["duplicates"] = [path for path in duplicates if path not in removed]
        if isinstance(records, dict):
            for path in removed:
                records.pop(path, None)
        if isinstance(plan.get("all_photo_paths"), list):
            plan["all_photo_paths"] = [path for path in plan["all_photo_paths"] if path not in removed]
        stats = plan.setdefault("duplicate_stats", {})
        stats["trashed_count"] = int(stats.get("trashed_count", 0) or 0) + trashed
        stats["trashed_bytes"] = int(stats.get("trashed_bytes", 0) or 0) + trashed_bytes
        atomic_write_json(plan_file, plan)
    summary = {"type": "complete", "action_type": action_type, "destination": "",
               "total": total, "trashed": trashed, "trashed_bytes": trashed_bytes, "skipped": skipped, "failed": failed, "trashed_paths": trashed_paths, "errors": errors}
    emit(summary)
    return summary



def relink_library_paths(plan_path: str, search_root_value: str) -> dict:
    """Safely repair stale library paths using unique filename + recorded-size matches."""
    plan_file = Path(plan_path).expanduser().resolve(strict=True)
    search_root = Path(search_root_value).expanduser().resolve(strict=True)
    if not plan_file.is_file() or not search_root.is_dir():
        raise ValueError("Choose an existing photo folder to search.")
    with plan_file.open("r", encoding="utf-8") as handle:
        plan = json.load(handle)
    buckets = plan.get("buckets")
    if not isinstance(buckets, dict):
        raise ValueError("The saved library has no photo buckets.")

    all_paths = set()
    years = buckets.get("years", {})
    if isinstance(years, dict):
        for paths in years.values():
            if isinstance(paths, list): all_paths.update(p for p in paths if isinstance(p, str))
    for key in ("best_shots", "duplicates", "screenshots", "unknown_date"):
        if isinstance(buckets.get(key), list): all_paths.update(p for p in buckets[key] if isinstance(p, str))
    if isinstance(plan.get("all_photo_paths"), list): all_paths.update(p for p in plan["all_photo_paths"] if isinstance(p, str))
    records = plan.get("photo_records", {}) if isinstance(plan.get("photo_records"), dict) else {}
    missing = [path for path in all_paths if not Path(path).is_file()]
    if not missing:
        return {"type": "complete", "relinked": 0, "remaining_missing": 0, "ambiguous": 0,
                "summary": "Successfully relinked 0 photos. 0 photos are still missing.", "plan": plan}

    by_name_size = defaultdict(list)
    by_name = defaultdict(list)
    for candidate in discover_images(search_root):
        try:
            if candidate.is_symlink() or not candidate.is_file(): continue
            resolved = str(candidate.resolve(strict=True))
            by_name[candidate.name.casefold()].append(resolved)
            by_name_size[(candidate.name.casefold(), candidate.stat().st_size)].append(resolved)
        except OSError:
            continue

    mapping = {}
    ambiguous = 0
    for old_path in missing:
        old = Path(old_path)
        record = records.get(old_path, {}) if isinstance(records, dict) else {}
        expected_size = record.get("size_bytes") if isinstance(record, dict) else None
        candidates = by_name_size.get((old.name.casefold(), int(expected_size)), []) if expected_size is not None else []
        if len(candidates) == 1:
            mapping[old_path] = candidates[0]
            continue
        if len(candidates) > 1:
            ambiguous += 1
            continue
        # File size can legitimately change when users re-export, optimize, or
        # restore a photo. If there is exactly one same-name candidate in the
        # chosen search tree, it is a safe deterministic fallback.
        name_candidates = by_name.get(old.name.casefold(), [])
        if len(name_candidates) == 1:
            mapping[old_path] = name_candidates[0]
        elif len(name_candidates) > 1:
            ambiguous += 1

    if mapping:
        for year, paths in list(years.items()) if isinstance(years, dict) else []:
            years[year] = list(dict.fromkeys(mapping.get(path, path) for path in paths))
        for key in ("best_shots", "duplicates", "screenshots", "unknown_date"):
            if isinstance(buckets.get(key), list):
                buckets[key] = list(dict.fromkeys(mapping.get(path, path) for path in buckets[key]))
        if isinstance(plan.get("all_photo_paths"), list):
            plan["all_photo_paths"] = list(dict.fromkeys(mapping.get(path, path) for path in plan["all_photo_paths"]))
        for error_key in ("errors", "backup_organize_errors"):
            if isinstance(plan.get(error_key), list):
                for item in plan[error_key]:
                    if isinstance(item, dict) and isinstance(item.get("path"), str):
                        item["path"] = mapping.get(item["path"], item["path"])
        updated_records = {}
        for old_path, record in records.items():
            new_path = mapping.get(old_path, old_path)
            if isinstance(record, dict): record["path"] = new_path
            updated_records[new_path] = record
        plan["photo_records"] = updated_records
        library_meta = plan.setdefault("_library", {})
        if isinstance(library_meta, dict):
            roots = library_meta.setdefault("source_roots", [])
            if isinstance(roots, list) and str(search_root) not in roots:
                roots.append(str(search_root))
        # Make the newly located backup folder the active root so subsequent
        # rescan and file actions do not depend on a stale, disconnected path.
        plan["source_root"] = str(search_root)
        settings = plan.setdefault("_settings", {})
        if isinstance(settings, dict): settings["backup_destination"] = str(search_root)
        atomic_write_json(plan_file, plan)

    remaining = sum(1 for path in all_paths if not Path(mapping.get(path, path)).is_file())
    summary = f"Successfully relinked {len(mapping)} photos. {remaining} photos are still missing."
    return {"type": "complete", "relinked": len(mapping), "remaining_missing": remaining,
            "ambiguous": ambiguous, "summary": summary, "plan": plan}


def create_preview(source_value: str, preview_dir_value: str) -> dict:
    """Create a browser-safe JPEG preview in the app cache without changing the source."""
    try:
        import pillow_heif  # type: ignore
        pillow_heif.register_heif_opener()
    except ImportError:
        pass
    source = Path(source_value).expanduser().resolve(strict=True)
    if not source.is_file():
        raise ValueError("The selected photo is not a regular file.")
    preview_dir = Path(preview_dir_value).expanduser().resolve()
    preview_dir.mkdir(parents=True, exist_ok=True)
    stat = source.stat()
    cache_key = hashlib.sha256(
        f"{source}|{stat.st_size}|{stat.st_mtime_ns}".encode("utf-8", errors="replace")
    ).hexdigest()
    destination = preview_dir / f"{cache_key}.jpg"
    if not destination.is_file():
        with Image.open(source) as opened:
            image = ImageOps.exif_transpose(opened)
            image.thumbnail((1400, 1400), Image.Resampling.LANCZOS)
            if image.mode not in ("RGB", "L"):
                image = image.convert("RGB")
            elif image.mode == "L":
                image = image.convert("RGB")
            temporary = destination.with_suffix(".tmp.jpg")
            image.save(temporary, format="JPEG", quality=86, optimize=True)
            temporary.replace(destination)
    return {"type": "complete", "preview_path": str(destination), "source": str(source)}


def sha256_file(path: Path, chunk_size: int = 1024 * 1024) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(chunk_size), b""):
            digest.update(chunk)
    return digest.hexdigest()


def copy_source_folder(source_value: str, destination_value: str, progress_every: int = 25) -> dict:
    """Copy supported photo files into a backup folder without changing the source.

    Relative directory structure is retained. Existing identical files are skipped;
    conflicting names receive a numbered suffix rather than being overwritten.
    """
    source = Path(source_value).expanduser().resolve(strict=True)
    destination = Path(destination_value).expanduser().resolve(strict=True)
    if not source.is_dir() or not destination.is_dir():
        raise ValueError("Source and backup destination must both be existing folders.")
    if source == destination or destination.is_relative_to(source) or source.is_relative_to(destination):
        raise ValueError("Choose separate source and backup folders; neither may contain the other.")

    paths = discover_images(source)
    total = len(paths)
    emit({"type": "start", "stage": "backup_copy", "total": total, "source": str(source), "destination": str(destination)})
    copied = skipped = failed = 0
    errors = []
    for index, raw_path in enumerate(paths, start=1):
        try:
            if raw_path.is_symlink():
                raise ValueError("Symbolic-link files are not copied.")
            src = raw_path.resolve(strict=True)
            if not src.is_file() or not src.is_relative_to(source):
                raise ValueError("Source is not a regular file inside the selected folder.")
            relative = src.relative_to(source)
            target_dir = destination / relative.parent
            # Do not traverse a symlink planted inside the destination tree.
            current = destination
            for part in relative.parent.parts:
                current = current / part
                if current.is_symlink():
                    raise ValueError("A destination subfolder is a symbolic link.")
            target_dir.mkdir(parents=True, exist_ok=True)
            base_target = target_dir / src.name
            source_hash = sha256_file(src)
            target = base_target
            suffix_index = 1
            while target.exists() or target.is_symlink():
                if target.is_file() and not target.is_symlink() and sha256_file(target) == source_hash:
                    skipped += 1
                    break
                target = target_dir / f"{src.stem}_{suffix_index}{src.suffix}"
                suffix_index += 1
            else:
                shutil.copy2(src, target)
                copied += 1
        except Exception as exc:
            failed += 1
            if len(errors) < 100:
                errors.append({"path": str(raw_path), "reason": str(exc)[:300]})
            warn(f"Could not back up {raw_path}: {exc}")

        if index % max(1, progress_every) == 0 or index == total:
            emit({
                "type": "progress", "stage": "backup_copy",
                "processed": index, "total": total, "copied": copied,
                "skipped": skipped, "failed": failed,
                "percent": round(index / total * 100, 2) if total else 100,
            })

    summary = {
        "type": "complete", "stage": "backup_copy",
        "source": str(source), "destination": str(destination),
        "total": total, "copied": copied, "skipped": skipped,
        "failed": failed, "errors": errors,
    }
    emit(summary)
    if failed:
        raise RuntimeError(f"{failed} photo file(s) could not be backed up. Successfully copied files are safe; retrying will skip identical copies.")
    return summary

def undo_last_sort(undo_log_path: str) -> dict:
    """Restore the most recent year-folder move without overwriting any file."""
    log_path = Path(undo_log_path).expanduser().resolve(strict=True)
    with log_path.open("r", encoding="utf-8") as handle:
        log = json.load(handle)
    moves = log.get("moves")
    if not isinstance(moves, list) or not moves:
        raise ValueError("There is no recent sort to undo.")
    restored, skipped, failed = 0, 0, 0
    errors, restored_files = [], []
    for entry in reversed(moves):
        original = Path(entry.get("original_path", ""))
        moved = Path(entry.get("moved_path", ""))
        try:
            if not moved.is_file() or moved.is_symlink():
                skipped += 1
                continue
            if original.exists():
                raise FileExistsError(f"Original location already contains a file: {original}")
            original.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(moved), str(original))
            restored_files.append({"source": str(moved), "destination": str(original)})
            restored += 1
        except Exception as exc:
            failed += 1
            if len(errors) < 100:
                errors.append({"path": str(moved), "reason": str(exc)[:300]})
    # Keep only entries that still need attention; never silently discard failures.
    remaining = [
        entry for entry in moves
        if Path(entry.get("moved_path", "")).exists()
    ]
    atomic_write_json(log_path, {"version": 1, "created_at": log.get("created_at"), "moves": remaining})
    summary = {"type": "complete", "action_type": "undo_sort", "restored": restored,
               "skipped": skipped, "failed": failed, "restored_files": restored_files,
               "undo_available": bool(remaining), "errors": errors}
    emit(summary)
    return summary


def parse_args(argv: Optional[Sequence[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Analyse a local photo folder and create sort_plan.json.")
    parser.add_argument("folder", nargs="?", help="Folder to scan recursively")
    parser.add_argument("--action", choices=["move_years", "organize_backup", "trash_duplicates", "move_selected_to_trip"], help="Execute a reviewed sort plan")
    parser.add_argument("--undo-last-sort", action="store_true", help="Undo the most recent year-folder move")
    parser.add_argument("--undo-log", help="App-data undo_log.json path")
    parser.add_argument("--copy-source", help="Copy supported photos from this source folder into --destination before analysis")
    parser.add_argument("--plan", help="Path to the reviewed sort_plan.json")
    parser.add_argument("--destination", default="", help="Destination base folder for move_years")
    parser.add_argument("--selected-path", action="append", default=[], help="Selected library photo path (repeat for multiple photos)")
    parser.add_argument("--trip-name", default="", help="Name of the destination trip folder")
    parser.add_argument("--make-preview", help="Create a browser-safe cached JPEG preview for one photo")
    parser.add_argument("--preview-dir", help="Directory for cached JPEG previews")
    parser.add_argument("--relink-library", help="Repair missing paths in a saved library JSON file")
    parser.add_argument("--search-root", help="Folder to search when relinking library photos")
    parser.add_argument(
        "--output",
        default="sort_plan.json",
        help="Output JSON path (default: sort_plan.json in the current working directory)",
    )
    parser.add_argument(
        "--phash-distance",
        type=int,
        default=PHASH_DISTANCE,
        help="Maximum pHash Hamming distance for perceptual duplicates (default: 4)",
    )
    parser.add_argument(
        "--progress-every",
        type=int,
        default=100,
        help="Emit a progress event every N discovered images (default: 100)",
    )
    return parser.parse_args(argv)


def main(argv: Optional[Sequence[str]] = None) -> int:
    args = parse_args(argv)
    if args.relink_library:
        if not args.search_root:
            warn("--search-root is required with --relink-library")
            return 2
        try:
            emit(relink_library_paths(args.relink_library, args.search_root))
            return 0
        except Exception as exc:
            warn(f"Could not relink library photos: {exc}")
            return 1

    if args.make_preview:
        if not args.preview_dir:
            warn("--preview-dir is required with --make-preview")
            return 2
        try:
            emit(create_preview(args.make_preview, args.preview_dir))
            return 0
        except Exception as exc:
            warn(f"Could not create photo preview: {exc}")
            return 1

    if args.undo_last_sort:
        if not args.undo_log:
            warn("--undo-log is required with --undo-last-sort")
            return 2
        try:
            undo_last_sort(args.undo_log)
            return 0
        except Exception as exc:
            warn(f"Undo failed: {exc}")
            return 1

    if args.copy_source:
        if not args.destination:
            warn("--destination is required with --copy-source")
            return 2
        try:
            copy_source_folder(args.copy_source, args.destination, args.progress_every)
            return 0
        except KeyboardInterrupt:
            warn("Backup copy interrupted. Source files remain untouched; copied files remain in the destination.")
            return 130
        except Exception as exc:
            warn(f"Backup copy failed: {exc}")
            return 1

    if args.action:
        if not args.plan:
            warn("--plan is required when --action is used")
            return 2
        if args.action == "move_years" and not args.destination:
            warn("--destination is required for move_years")
            return 2
        try:
            execute_sort_plan(args.plan, args.action, args.destination, args.undo_log, args.selected_path, args.trip_name)
            return 0
        except KeyboardInterrupt:
            warn("Interrupted. Files already moved to year folders or Trash remain there; no permanent deletion occurred.")
            return 130
        except Exception as exc:
            warn(f"File action failed: {exc}")
            return 1

    if not args.folder:
        warn("A photo folder is required for analysis.")
        return 2
    root = Path(args.folder).expanduser().resolve()
    output = Path(args.output).expanduser().resolve()

    if not root.exists():
        warn(f"Folder does not exist: {root}")
        return 2
    if not root.is_dir():
        warn(f"Path is not a directory: {root}")
        return 2
    if args.phash_distance < 0 or args.phash_distance > 16:
        warn("--phash-distance must be between 0 and 16")
        return 2
    if args.progress_every < 1:
        warn("--progress-every must be at least 1")
        return 2

    try:
        try:
            import pillow_heif  # type: ignore
            pillow_heif.register_heif_opener()
        except ImportError:
            warn("pillow-heif is not installed; HEIC/HEIF files may be skipped. Install: pip install pillow-heif")
        except Exception as exc:
            warn(f"Could not register HEIC decoder: {exc}")

        plan = build_sort_plan(root, output, args.phash_distance, args.progress_every)
        atomic_write_json(output, plan)
        emit({
            "type": "complete",
            "output": str(output),
            "total_processed": plan["total_processed"],
            "total_found": plan["total_found"],
            "failed": plan["failed_count"],
            "duplicate_groups": plan["duplicate_groups"],
        })
        return 0
    except KeyboardInterrupt:
        warn("Interrupted by user; no source files were changed.")
        return 130
    except Exception as exc:
        warn(f"Fatal engine error: {exc}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
