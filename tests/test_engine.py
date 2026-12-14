import json
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "engine"))
import engine


class EnginePreviewTests(unittest.TestCase):
    def test_sort_plan_reports_counts_for_the_current_scan_only(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            Image.new("RGB", (80, 60), (255, 0, 0)).save(root / "one.png")
            Image.new("RGB", (80, 60), (0, 255, 0)).save(root / "two.png")

            plan = engine.build_sort_plan(root, root / "sort_plan.json", 4, 1)

            self.assertEqual(plan["current_scan_total"], 2)
            self.assertEqual(plan["current_scan_processed"], 2)
            self.assertEqual(plan["total_found"], 2)
            self.assertEqual(len(plan["photo_records"]), 2)

    def test_preview_converts_png_to_browser_safe_jpeg_without_touching_source(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            source = root / "source.png"
            Image.new("RGBA", (180, 120), (240, 120, 80, 100)).save(source)
            original = source.read_bytes()

            result = engine.create_preview(str(source), str(root / "previews"))
            preview = Path(result["preview_path"])

            self.assertTrue(preview.is_file())
            self.assertEqual(Image.open(preview).format, "JPEG")
            self.assertEqual(source.read_bytes(), original)


class LibraryRelinkTests(unittest.TestCase):
    def test_relinks_missing_path_by_unique_filename_and_size(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            old_root = root / "old-backup"
            new_root = root / "new-backup"
            old_root.mkdir()
            (new_root / "nested").mkdir(parents=True)
            missing = old_root / "2025" / "family.jpg"
            located = new_root / "nested" / "family.jpg"
            located.write_bytes(b"exact same backup bytes")
            plan_file = root / "library.json"
            plan = {
                "source_root": str(old_root),
                "_settings": {"backup_destination": str(old_root)},
                "_library": {"source_roots": [str(old_root)]},
                "buckets": {"years": {"2025": [str(missing)]}, "best_shots": [], "duplicates": [], "screenshots": []},
                "photo_records": {str(missing): {"path": str(missing), "size_bytes": located.stat().st_size}},
            }
            plan_file.write_text(json.dumps(plan), encoding="utf-8")

            result = engine.relink_library_paths(str(plan_file), str(new_root))
            repaired = json.loads(plan_file.read_text(encoding="utf-8"))
            new_path = str(located.resolve())
            self.assertEqual(result["relinked"], 1)
            self.assertEqual(result["remaining_missing"], 0)
            self.assertEqual(repaired["buckets"]["years"]["2025"], [new_path])
            self.assertIn(new_path, repaired["photo_records"])
            self.assertEqual(repaired["source_root"], str(new_root.resolve()))
            self.assertEqual(repaired["_settings"]["backup_destination"], str(new_root.resolve()))

    def test_relinks_unique_filename_when_file_size_has_changed(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            old_root = root / "old"
            search_root = root / "restored"
            old_root.mkdir()
            search_root.mkdir()
            missing = old_root / "LOGO 7.jpg"
            located = search_root / "LOGO 7.jpg"
            located.write_bytes(b"newly exported image with a different size")
            plan_file = root / "library.json"
            plan = {
                "buckets": {"years": {"2025": [str(missing)]}, "best_shots": [], "duplicates": [], "screenshots": []},
                "photo_records": {str(missing): {"path": str(missing), "size_bytes": 1}},
            }
            plan_file.write_text(json.dumps(plan), encoding="utf-8")

            result = engine.relink_library_paths(str(plan_file), str(search_root))
            self.assertEqual(result["relinked"], 1)
            self.assertEqual(result["remaining_missing"], 0)
            self.assertEqual(result["summary"], "Successfully relinked 1 photos. 0 photos are still missing.")
            self.assertEqual(json.loads(plan_file.read_text(encoding="utf-8"))["buckets"]["years"]["2025"], [str(located.resolve())])

    def test_does_not_guess_between_duplicate_filename_and_size_matches(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            old_root = root / "old"
            search_root = root / "search"
            old_root.mkdir()
            (search_root / "one").mkdir(parents=True)
            (search_root / "two").mkdir()
            missing = old_root / "family.jpg"
            data = b"same-sized candidate"
            (search_root / "one" / "family.jpg").write_bytes(data)
            (search_root / "two" / "family.jpg").write_bytes(data)
            plan_file = root / "library.json"
            plan = {
                "source_root": str(old_root),
                "buckets": {"years": {"2025": [str(missing)]}, "best_shots": [], "duplicates": [], "screenshots": []},
                "photo_records": {str(missing): {"path": str(missing), "size_bytes": len(data)}},
            }
            plan_file.write_text(json.dumps(plan), encoding="utf-8")

            result = engine.relink_library_paths(str(plan_file), str(search_root))
            self.assertEqual(result["relinked"], 0)
            self.assertEqual(result["remaining_missing"], 1)
            self.assertEqual(result["ambiguous"], 1)
            self.assertEqual(json.loads(plan_file.read_text(encoding="utf-8"))["buckets"]["years"]["2025"], [str(missing)])


class OrganisedBackupTests(unittest.TestCase):
    def test_organise_backup_includes_every_category_and_preserves_external_originals(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            source = root / "originals"
            backup = root / "backup"
            source.mkdir()
            backup.mkdir()
            files = {
                "dated.jpg": b"dated photo",
                "duplicate.jpg": b"duplicate copy",
                "screen.jpg": b"screenshot",
                "unknown.jpg": b"unknown date",
                "unreadable.jpg": b"not decodable but still copied",
            }
            paths = {}
            for name, data in files.items():
                path = source / name
                path.write_bytes(data)
                paths[name] = str(path)
            plan_file = root / "library.json"
            plan = {
                "source_root": str(source),
                "all_photo_paths": list(paths.values()),
                "photo_records": {
                    paths["dated.jpg"]: {"path": paths["dated.jpg"], "year": 2022, "date_source": "exif"},
                    paths["duplicate.jpg"]: {"path": paths["duplicate.jpg"], "year": 2021, "date_source": "exif"},
                    paths["screen.jpg"]: {"path": paths["screen.jpg"], "year": 2023, "date_source": "exif", "is_screenshot": True},
                    paths["unknown.jpg"]: {"path": paths["unknown.jpg"], "year": 1970, "date_source": "unknown"},
                },
                "buckets": {
                    "years": {"2022": [paths["dated.jpg"]], "2021": [paths["duplicate.jpg"]]},
                    "best_shots": [], "duplicates": [paths["duplicate.jpg"]],
                    "screenshots": [paths["screen.jpg"]], "unknown_date": [],
                },
                "errors": [{"path": paths["unreadable.jpg"], "reason": "decoder failed"}],
            }
            plan_file.write_text(json.dumps(plan), encoding="utf-8")

            result = engine.execute_sort_plan(str(plan_file), "organize_backup", str(backup))
            updated = json.loads(plan_file.read_text(encoding="utf-8"))

            expected = {
                "dated.jpg": backup / "2022" / "dated.jpg",
                "duplicate.jpg": backup / "Duplicates" / "duplicate.jpg",
                "screen.jpg": backup / "Screenshots" / "screen.jpg",
                "unknown.jpg": backup / "Unknown Date" / "unknown.jpg",
                "unreadable.jpg": backup / "Unknown Date" / "unreadable.jpg",
            }
            for name, target in expected.items():
                self.assertTrue(target.is_file(), name)
                self.assertEqual(target.read_bytes(), files[name])
                self.assertEqual((source / name).read_bytes(), files[name])
                self.assertIn(str(target.resolve()), updated["all_photo_paths"])
            self.assertEqual(updated["buckets"]["unknown_date"], [
                str(expected["unknown.jpg"].resolve()), str(expected["unreadable.jpg"].resolve())
            ])
            self.assertEqual(updated["buckets"]["duplicates"], [str(expected["duplicate.jpg"].resolve())])
            self.assertEqual(updated["buckets"]["screenshots"], [str(expected["screen.jpg"].resolve())])
            self.assertEqual(result["failed"], 0)
            self.assertEqual(result["organised"], 5)
            self.assertEqual(updated["source_root"], str(backup.resolve()))
            self.assertIn(str(backup.resolve()), updated["_library"]["source_roots"])
            self.assertEqual(len(updated["photo_records"]), 4)

    def test_organise_backup_preserves_existing_trip_subfolders(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            backup = root / "backup"
            trip_dir = backup / "2025" / "Dubai"
            trip_dir.mkdir(parents=True)
            photo = trip_dir / "family.jpg"
            photo.write_bytes(b"trip folder photo")
            plan_file = root / "library.json"
            plan = {
                "source_root": str(backup),
                "_settings": {"backup_destination": str(backup)},
                "all_photo_paths": [str(photo)],
                "photo_records": {str(photo): {"path": str(photo), "year": 2025, "date_source": "exif"}},
                "buckets": {"years": {"2025": [str(photo)]}, "best_shots": [], "duplicates": [], "screenshots": []},
            }
            plan_file.write_text(json.dumps(plan), encoding="utf-8")
            result = engine.execute_sort_plan(str(plan_file), "organize_backup", str(backup))
            self.assertTrue(photo.is_file())
            self.assertFalse((backup / "2025" / "family.jpg").exists())
            self.assertEqual(result["skipped"], 1)
            self.assertEqual(result["failed"], 0)

    def test_organise_backup_never_overwrites_existing_destination_files(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            source, backup = root / "source", root / "backup"
            source.mkdir()
            backup.mkdir()
            photo = source / "same.jpg"
            photo.write_bytes(b"new photo")
            year_dir = backup / "2024"
            year_dir.mkdir()
            (year_dir / "same.jpg").write_bytes(b"existing file")
            plan_file = root / "library.json"
            plan = {
                "source_root": str(source),
                "all_photo_paths": [str(photo)],
                "photo_records": {str(photo): {"path": str(photo), "year": 2024, "date_source": "exif"}},
                "buckets": {"years": {"2024": [str(photo)]}, "best_shots": [], "duplicates": [], "screenshots": []},
            }
            plan_file.write_text(json.dumps(plan), encoding="utf-8")
            result = engine.execute_sort_plan(str(plan_file), "organize_backup", str(backup))
            self.assertEqual((year_dir / "same.jpg").read_bytes(), b"existing file")
            self.assertEqual((year_dir / "same_1.jpg").read_bytes(), b"new photo")
            self.assertEqual(result["failed"], 0)


class TripFolderTests(unittest.TestCase):
    def make_plan(self, root: Path, library_photo: Path, plan_file: Path):
        plan = {
            "source_root": str(root / "backup"),
            "all_photo_paths": [str(library_photo)],
            "buckets": {
                "years": {"2025": [str(library_photo)]},
                "best_shots": [],
                "duplicates": [],
                "screenshots": [],
            },
            "photo_records": {
                str(library_photo): {"path": str(library_photo), "size_bytes": library_photo.stat().st_size}
            },
        }
        plan_file.write_text(json.dumps(plan), encoding="utf-8")

    def test_year_sort_then_trip_move_can_be_undone_to_original_library_path(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            originals = root / "originals"
            backup = root / "backup"
            destination = root / "organised"
            for folder in (originals, backup, destination):
                folder.mkdir()
            source = originals / "family.jpg"
            source.write_bytes(b"original source remains unchanged")
            library_copy = backup / "family.jpg"
            library_copy.write_bytes(b"safe library copy")
            plan_file = root / "library.json"
            undo_log = root / "undo_log.json"
            self.make_plan(root, library_copy, plan_file)

            year_result = engine.execute_sort_plan(
                str(plan_file), "move_years", str(destination), str(undo_log)
            )
            year_path = destination / "2025" / "family.jpg"
            self.assertTrue(year_path.is_file())
            self.assertEqual(source.read_bytes(), b"original source remains unchanged")
            self.assertEqual(year_result["moved"], 1)

            trip_result = engine.execute_sort_plan(
                str(plan_file), "move_selected_to_trip", "",
                str(undo_log), [str(year_path)], "Dubai"
            )
            trip_path = destination / "2025" / "Dubai" / "family.jpg"
            self.assertTrue(trip_path.is_file())
            self.assertEqual(trip_result["moved"], 1)
            indexed_trip_path = json.loads(plan_file.read_text(encoding="utf-8"))["all_photo_paths"][0]
            self.assertTrue(Path(indexed_trip_path).samefile(trip_path))

            undo = engine.undo_last_sort(str(undo_log))
            self.assertTrue(library_copy.is_file())
            self.assertFalse(year_path.exists())
            self.assertFalse(trip_path.exists())
            self.assertEqual(library_copy.read_bytes(), b"safe library copy")
            self.assertEqual(source.read_bytes(), b"original source remains unchanged")
            self.assertEqual(undo["restored"], 2)
            self.assertFalse(undo["undo_available"])

    def test_trip_folder_collision_uses_numbered_filename(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            originals = root / "originals"
            organised = root / "organised"
            year_dir = organised / "2025"
            trip_dir = year_dir / "Dubai"
            (root / "backup").mkdir()
            for folder in (originals, trip_dir):
                folder.mkdir(parents=True, exist_ok=True)
            source = originals / "family.jpg"
            source.write_bytes(b"safe copy")
            year_dir.mkdir(exist_ok=True)
            library_photo = year_dir / "family.jpg"
            library_photo.write_bytes(b"safe copy")
            existing = trip_dir / "family.jpg"
            existing.write_bytes(b"existing trip photo")
            plan_file = root / "library.json"
            undo_log = root / "undo_log.json"
            self.make_plan(root, library_photo, plan_file)

            result = engine.execute_sort_plan(
                str(plan_file), "move_selected_to_trip", "",
                str(undo_log), [str(library_photo)], "Dubai"
            )
            self.assertEqual(result["moved"], 1)
            self.assertEqual((trip_dir / "family.jpg").read_bytes(), b"existing trip photo")
            self.assertEqual((trip_dir / "family_1.jpg").read_bytes(), b"safe copy")

    def test_trip_can_be_created_before_year_sort_and_is_preserved(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            originals = root / "originals"
            backup = root / "backup"
            destination = root / "organised"
            for folder in (originals, backup, destination):
                folder.mkdir()
            source = originals / "holiday.jpg"
            source.write_bytes(b"original phone/computer source")
            library_copy = backup / "holiday.jpg"
            library_copy.write_bytes(b"safe library copy")
            plan_file = root / "library.json"
            undo_log = root / "undo_log.json"
            self.make_plan(root, library_copy, plan_file)

            trip = engine.execute_sort_plan(
                str(plan_file), "move_selected_to_trip", "", str(undo_log),
                [str(library_copy)], "Rome"
            )
            pre_sort_trip = backup / "2025" / "Rome" / "holiday.jpg"
            self.assertEqual(trip["moved"], 1)
            self.assertTrue(pre_sort_trip.is_file())

            year = engine.execute_sort_plan(
                str(plan_file), "move_years", str(destination), str(undo_log)
            )
            organised_trip = destination / "2025" / "Rome" / "holiday.jpg"
            self.assertEqual(year["moved"], 1)
            self.assertTrue(organised_trip.is_file())
            self.assertEqual(source.read_bytes(), b"original phone/computer source")

            undo = engine.undo_last_sort(str(undo_log))
            self.assertTrue(library_copy.is_file())
            self.assertEqual(library_copy.read_bytes(), b"safe library copy")
            self.assertEqual(source.read_bytes(), b"original phone/computer source")
            self.assertFalse(undo["undo_available"])

    def test_mixed_year_selection_uses_majority_year_for_one_trip_folder(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            source_2024_a = root / "2024" / "a.jpg"
            source_2024_b = root / "2024" / "b.jpg"
            source_2025 = root / "2025" / "c.jpg"
            for path in (source_2024_a, source_2024_b, source_2025):
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(path.name.encode("utf-8"))
            plan_file = root / "library.json"
            plan = {
                "source_root": str(root),
                "buckets": {"years": {"2024": [str(source_2024_a), str(source_2024_b)], "2025": [str(source_2025)]},
                            "best_shots": [], "duplicates": [], "screenshots": []},
                "photo_records": {
                    str(source_2024_a): {"path": str(source_2024_a), "year": 2024},
                    str(source_2024_b): {"path": str(source_2024_b), "year": 2024},
                    str(source_2025): {"path": str(source_2025), "year": 2025},
                },
            }
            plan_file.write_text(json.dumps(plan), encoding="utf-8")
            result = engine.execute_sort_plan(
                str(plan_file), "move_selected_to_trip", "", str(root / "undo.json"),
                [str(source_2024_a), str(source_2024_b), str(source_2025)], "Family Holiday"
            )
            trip_dir = root / "2024" / "Family Holiday"
            self.assertEqual(result["moved"], 3)
            self.assertEqual(result["destination_year"], "2024")
            self.assertTrue((trip_dir / "a.jpg").is_file())
            self.assertTrue((trip_dir / "b.jpg").is_file())
            self.assertTrue((trip_dir / "c.jpg").is_file())
            updated = json.loads(plan_file.read_text(encoding="utf-8"))
            self.assertEqual(len(updated["buckets"]["years"]["2024"]), 3)
            self.assertEqual(updated["buckets"]["years"]["2025"], [])

    def test_invalid_trip_name_is_rejected_without_moving_files(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            originals = root / "originals"
            year_dir = root / "organised" / "2025"
            originals.mkdir()
            (root / "backup").mkdir()
            year_dir.mkdir(parents=True)
            source = originals / "family.jpg"
            source.write_bytes(b"safe copy")
            library_photo = year_dir / "family.jpg"
            library_photo.write_bytes(b"safe copy")
            plan_file = root / "library.json"
            self.make_plan(root, library_photo, plan_file)

            with self.assertRaises(ValueError):
                engine.execute_sort_plan(
                    str(plan_file), "move_selected_to_trip", "",
                    str(root / "undo_log.json"), [str(library_photo)], "../outside"
                )
            self.assertTrue(library_photo.is_file())


if __name__ == "__main__":
    unittest.main()
