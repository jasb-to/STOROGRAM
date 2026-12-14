#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde_json::Value;
use std::{
    fs,
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Emitter, Manager};


/// Resolve the standalone bundled engine for production builds, while retaining
/// the source-Python bridge for local development.
fn engine_command(app: &AppHandle) -> Result<Command, String> {
    let executable_name = if cfg!(windows) { "storogram-engine.exe" } else { "storogram-engine" };
    if let Ok(resources) = app.path().resource_dir() {
        // Tauri's resource_dir points to Contents/Resources on macOS and the
        // installed resource directory on Windows. Support both the flattened
        // layout used by the current config and the legacy preserved subfolder.
        let candidates = [
            resources.join(executable_name),
            resources.join("resources").join(executable_name),
        ];
        for bundled in candidates {
            if bundled.is_file() {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let mode = fs::metadata(&bundled)
                        .map_err(|e| format!("Could not inspect bundled photo engine permissions: {e}"))?
                        .permissions()
                        .mode();
                    if mode & 0o111 == 0 {
                        return Err(format!(
                            "The bundled photo engine exists but is not executable: {}. The installer build must preserve chmod +x.",
                            bundled.display()
                        ));
                    }
                }
                return Ok(Command::new(bundled));
            }
        }
    }

    if !cfg!(debug_assertions) {
        return Err(format!(
            "The bundled STOROGRAM photo engine is missing. Expected {executable_name} in the application resource directory (or its legacy resources/ subfolder). Rebuild the installer with the engine resource included."
        ));
    }
    let project_root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .ok_or("Could not resolve the project root")?;
    let script = project_root.join("engine").join("engine.py");
    if !script.is_file() {
        return Err("The development photo engine could not be found in engine/engine.py.".into());
    }
    let python = std::env::var("STOROGRAM_PYTHON").unwrap_or_else(|_| {
        if cfg!(windows) { "python".into() } else { "python3".into() }
    });
    let mut command = Command::new(&python);
    command.arg(script);
    Ok(command)
}

fn emit_json(app: &AppHandle, event: &str, payload: Value) {
    if let Err(error) = app.emit(event, payload) {
        eprintln!("Could not emit {event}: {error}");
    }
}

fn collect_photo_paths(plan: &Value) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    let buckets = match plan.get("buckets") {
        Some(value) => value,
        None => return paths,
    };

    if let Some(years) = buckets.get("years").and_then(Value::as_object) {
        for files in years.values().filter_map(Value::as_array) {
            paths.extend(files.iter().filter_map(Value::as_str).map(PathBuf::from));
        }
    }

    for key in ["best_shots", "duplicates", "screenshots", "unknown_date"] {
        if let Some(files) = buckets.get(key).and_then(Value::as_array) {
            paths.extend(files.iter().filter_map(Value::as_str).map(PathBuf::from));
        }
    }

    if let Some(all) = plan.get("all_photo_paths").and_then(Value::as_array) {
        paths.extend(all.iter().filter_map(Value::as_str).map(PathBuf::from));
    }
    paths.sort();
    paths.dedup();
    paths
}

fn run_analysis(app: AppHandle, folder_path: String, backup_destination: Option<String>) -> Result<Value, String> {
    let folder = PathBuf::from(folder_path.trim()).canonicalize()
        .map_err(|e| format!("Could not open selected folder: {e}"))?;
    if !folder.is_dir() {
        return Err("The selected path is not a folder.".into());
    }

    let cache_dir = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&cache_dir).map_err(|e| format!("Could not create app cache: {e}"))?;
    let output_path = cache_dir.join("sort_plan.json");

    let mut child = engine_command(&app)?
        .arg(&folder)
        .arg("--output")
        .arg(&output_path)
        .arg("--progress-every")
        .arg("1")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Could not start the STOROGRAM photo engine: {e}"))?;

    let stdout = child.stdout.take().ok_or("Could not read Python stdout")?;
    let stderr = child.stderr.take().ok_or("Could not read Python stderr")?;

    let app_for_stdout = app.clone();
    let stdout_reader = thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { continue };
            match serde_json::from_str::<Value>(&line) {
                Ok(payload) => {
                    emit_json(&app_for_stdout, "progress_update", payload);
                }
                Err(_) => eprintln!("[STOROGRAM engine stdout] {line}"),
            }
        }
    });

    let stderr_reader = thread::spawn(move || {
        let mut diagnostics = String::new();
        for line in BufReader::new(stderr).lines().flatten() {
            eprintln!("[STOROGRAM engine] {line}");
            if diagnostics.len() < 8_000 {
                diagnostics.push_str(&line);
                diagnostics.push('\n');
            }
        }
        diagnostics
    });

    let status = child.wait().map_err(|e| format!("Could not wait for Python engine: {e}"))?;
    let _ = stdout_reader.join();
    let diagnostics = stderr_reader.join().unwrap_or_default();

    if !status.success() {
        let message = if diagnostics.trim().is_empty() {
            format!("Photo analysis failed (exit code {}).", status.code().unwrap_or(-1))
        } else {
            diagnostics
        };
        let payload = serde_json::json!({ "message": message });
        emit_json(&app, "analysis_error", payload);
        return Err(message);
    }

    let plan_text = fs::read_to_string(&output_path)
        .map_err(|e| format!("Engine finished, but sort_plan.json could not be read: {e}"))?;
    let plan: Value = serde_json::from_str(&plan_text)
        .map_err(|e| format!("sort_plan.json is invalid JSON: {e}"))?;
    // Keep the scan result separate from the persistent library. The Theater
    // receives only this run's sort_plan.json; the merged library is saved for
    // the Library screen and is loaded only when the user chooses "View Library".
    let current_scan_plan = plan.clone();
    let mut merged_library = persist_merged_library(&app, plan)?;
    if let Some(destination) = backup_destination {
        if let Some(object) = merged_library.as_object_mut() {
            let settings = object.entry("_settings").or_insert_with(|| serde_json::json!({}));
            if !settings.is_object() { *settings = serde_json::json!({}); }
            settings["backup_destination"] = Value::String(destination);
        }
        let library_path = library_file(&app)?;
        write_library(&library_path, &merged_library)?;
    }

    // Grant image access only to paths in this scan's sort_plan.json.
    for path in collect_photo_paths(&current_scan_plan) {
        if path.is_file() {
            app.asset_protocol_scope()
                .allow_file(path)
                .map_err(|e| format!("Could not grant image access: {e}"))?;
        }
    }

    emit_json(&app, "analysis_complete", current_scan_plan);
    // Keep the command return value as the durable library for callers that
    // explicitly request it; the Theater consumes the separate event above.
    Ok(merged_library)
}

#[tauri::command]
async fn analyze_photos(app: AppHandle, folder_path: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || run_analysis(app, folder_path, None))
        .await
        .map_err(|e| format!("Analysis task failed: {e}"))?
}


fn run_file_actions(
    app: AppHandle,
    action_type: String,
    destination: String,
    selected_paths: Vec<String>,
    trip_name: String,
) -> Result<Value, String> {
    if action_type != "move_years" && action_type != "organize_backup" && action_type != "trash_duplicates" && action_type != "move_selected_to_trip" {
        return Err("Unsupported file action.".into());
    }

    // Always execute against the authoritative persistent library in AppData.
    // Do not depend on a cached sort_plan.json path passed from the UI.
    let plan = library_file(&app)?;
    if !plan.is_file() {
        return Err("Your saved photo library could not be found. Please rescan the library before trying this action.".into());
    }

    let destination_path = if action_type == "move_years" || action_type == "organize_backup" {
        let path = PathBuf::from(destination.trim()).canonicalize()
            .map_err(|e| format!("Could not open the selected destination folder: {e}"))?;
        if !path.is_dir() {
            return Err("The selected destination is not a folder.".into());
        }
        path
    } else {
        PathBuf::new()
    };

    let mut command = engine_command(&app)?;
    let undo_log = app.path().app_data_dir().map_err(|e| e.to_string())?.join("undo_log.json");
    command.arg("--action").arg(&action_type)
        .arg("--plan").arg(&plan)
        .arg("--undo-log").arg(&undo_log)
        .arg("--progress-every").arg("10");
    if action_type == "move_years" || action_type == "organize_backup" {
        command.arg("--destination").arg(&destination_path);
    } else if action_type == "move_selected_to_trip" {
        command.arg("--trip-name").arg(&trip_name);
        for selected_path in selected_paths {
            command.arg("--selected-path").arg(selected_path);
        }
    }
    let mut child = command.stdout(Stdio::piped()).stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Could not start the STOROGRAM photo engine: {e}"))?;

    let stdout = child.stdout.take().ok_or("Could not read Python stdout")?;
    let stderr = child.stderr.take().ok_or("Could not read Python stderr")?;
    let final_event: Arc<Mutex<Option<Value>>> = Arc::new(Mutex::new(None));
    let final_event_reader = Arc::clone(&final_event);
    let app_for_stdout = app.clone();
    let stdout_reader = thread::spawn(move || {
        for line in BufReader::new(stdout).lines().flatten() {
            match serde_json::from_str::<Value>(&line) {
                Ok(payload) => {
                    if payload.get("type").and_then(Value::as_str) == Some("complete") {
                        if let Ok(mut slot) = final_event_reader.lock() {
                            *slot = Some(payload.clone());
                        }
                    }
                    emit_json(&app_for_stdout, "progress_update", payload);
                }
                Err(_) => eprintln!("[STOROGRAM action stdout] {line}"),
            }
        }
    });
    let stderr_reader = thread::spawn(move || {
        let mut diagnostics = String::new();
        for line in BufReader::new(stderr).lines().flatten() {
            eprintln!("[STOROGRAM action] {line}");
            if diagnostics.len() < 8_000 {
                diagnostics.push_str(&line);
                diagnostics.push('\n');
            }
        }
        diagnostics
    });

    let status = child.wait().map_err(|e| format!("Could not wait for Python action: {e}"))?;
    let _ = stdout_reader.join();
    let diagnostics = stderr_reader.join().unwrap_or_default();
    if !status.success() {
        let message = if diagnostics.trim().is_empty() {
            format!("File action failed (exit code {}).", status.code().unwrap_or(-1))
        } else {
            diagnostics
        };
        emit_json(&app, "action_error", serde_json::json!({ "message": message }));
        return Err(message);
    }

    let mut summary = final_event.lock().map_err(|_| "Could not read action result")?
        .clone().unwrap_or_else(|| serde_json::json!({}));
    if let Some(moved_files) = summary.get("moved_files").and_then(Value::as_array) {
        for item in moved_files {
            if let Some(path) = item.get("destination").and_then(Value::as_str) {
                let destination_file = PathBuf::from(path);
                if destination_file.is_file() {
                    app.asset_protocol_scope()
                        .allow_file(destination_file)
                        .map_err(|e| format!("Could not grant access to moved photo: {e}"))?;
                }
            }
        }
    }
    if let Some(object) = summary.as_object_mut() {
        object.insert("action_type".into(), Value::String(action_type.clone()));
        if action_type == "move_years" || action_type == "organize_backup" {
            object.insert("destination".into(), Value::String(destination_path.to_string_lossy().to_string()));
        }
    }
    if action_type == "move_years" {
        if let Some(moved) = summary.get("moved").and_then(Value::as_u64) {
            summary["undo_available"] = Value::Bool(moved > 0);
        }
    }
    emit_json(&app, "action_complete", summary.clone());
    Ok(summary)
}

fn replace_paths(value: &mut Value, mapping: &std::collections::HashMap<String, String>) {
    match value {
        Value::String(text) => {
            if let Some(replacement) = mapping.get(text) { *text = replacement.clone(); }
        }
        Value::Array(items) => for item in items { replace_paths(item, mapping); },
        Value::Object(items) => for item in items.values_mut() { replace_paths(item, mapping); },
        _ => {}
    }
}

fn run_undo_last_sort(app: AppHandle) -> Result<Value, String> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let undo_log = data_dir.join("undo_log.json");
    if !undo_log.is_file() { return Err("There is no recent year-folder sort to undo.".into()); }
    let output = engine_command(&app)?.arg("--undo-last-sort").arg("--undo-log").arg(&undo_log)
        .output().map_err(|e| format!("Could not start undo: {e}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }
    let stdout_text = String::from_utf8_lossy(&output.stdout);
    let summary_line = stdout_text.lines().find(|line| line.contains("\"action_type\":\"undo_sort\""))
        .ok_or("Undo completed but no result was returned")?;
    let mut summary: Value = serde_json::from_str(summary_line).map_err(|e| e.to_string())?;
    let mut mapping = std::collections::HashMap::new();
    if let Some(files) = summary.get("restored_files").and_then(Value::as_array) {
        for file in files {
            if let (Some(from), Some(to)) = (file.get("source").and_then(Value::as_str), file.get("destination").and_then(Value::as_str)) {
                mapping.insert(from.to_owned(), to.to_owned());
                let restored = PathBuf::from(to);
                if restored.is_file() { app.asset_protocol_scope().allow_file(restored).map_err(|e| e.to_string())?; }
            }
        }
    }
    // A photo may have been moved more than once (year folder, then trip folder).
    // Collapse those restore hops so the library points to the final restored path.
    let initial_mapping = mapping.clone();
    for (origin, first_target) in initial_mapping {
        let mut target = first_target;
        let mut visited = std::collections::HashSet::new();
        visited.insert(origin.clone());
        while visited.insert(target.clone()) {
            match mapping.get(&target) {
                Some(next) => target = next.clone(),
                None => break,
            }
        }
        mapping.insert(origin, target);
    }
    if let Some(files) = summary.get_mut("restored_files").and_then(Value::as_array_mut) {
        for file in files {
            if let Some(from) = file.get("source").and_then(Value::as_str).map(str::to_owned) {
                if let Some(final_path) = mapping.get(&from) {
                    file["destination"] = Value::String(final_path.clone());
                }
            }
        }
    }

    let library_path = library_file(&app)?;
    if library_path.is_file() {
        let mut plan: Value = serde_json::from_str(&fs::read_to_string(&library_path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        replace_paths(&mut plan, &mapping);
        if let Some(records) = plan.get_mut("photo_records").and_then(Value::as_object_mut) {
            let old_records = std::mem::take(records);
            for (path, mut record) in old_records {
                let restored_path = mapping.get(&path).cloned().unwrap_or(path);
                if let Some(object) = record.as_object_mut() { object.insert("path".into(), Value::String(restored_path.clone())); }
                records.insert(restored_path, record);
            }
        }
        let remaining = summary.get("undo_available").and_then(Value::as_bool).unwrap_or(false);
        if let Some(object) = plan.as_object_mut() { object.insert("_undo_available".into(), Value::Bool(remaining)); }
        write_library(&library_path, &plan)?;
    }
    let remaining = summary.get("undo_available").and_then(Value::as_bool).unwrap_or(false);
    if !remaining { let _ = fs::remove_file(&undo_log); }
    summary["undo_available"] = Value::Bool(remaining);
    emit_json(&app, "undo_complete", summary.clone());
    Ok(summary)
}

#[tauri::command]
async fn undo_last_sort(app: AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || run_undo_last_sort(app))
        .await.map_err(|e| format!("Undo task failed: {e}"))?
}

#[tauri::command]
async fn execute_file_actions(
    app: AppHandle,
    action_type: String,
    destination: String,
    selected_paths: Vec<String>,
    trip_name: String,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || run_file_actions(app, action_type, destination, selected_paths, trip_name))
        .await
        .map_err(|e| format!("File action task failed: {e}"))?
}


fn library_file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| format!("Could not locate STOROGRAM app data: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create STOROGRAM app data: {e}"))?;
    Ok(dir.join("library.json"))
}

fn write_library(path: &Path, value: &Value) -> Result<(), String> {
    let parent = path.parent().ok_or("Library path has no parent directory")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let temp = path.with_extension("json.tmp");
    let bytes = serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?;
    fs::write(&temp, bytes).map_err(|e| format!("Could not write library: {e}"))?;
    fs::rename(&temp, path).map_err(|e| format!("Could not replace library.json: {e}"))?;
    Ok(())
}

fn path_list(plan: &Value) -> Vec<String> {
    let mut paths = Vec::new();
    if let Some(years) = plan.pointer("/buckets/years").and_then(Value::as_object) {
        for list in years.values().filter_map(Value::as_array) {
            paths.extend(list.iter().filter_map(Value::as_str).map(str::to_owned));
        }
    }
    for key in ["best_shots", "duplicates", "screenshots", "unknown_date"] {
        if let Some(list) = plan.pointer(&format!("/buckets/{key}")).and_then(Value::as_array) {
            paths.extend(list.iter().filter_map(Value::as_str).map(str::to_owned));
        }
    }
    if let Some(all) = plan.get("all_photo_paths").and_then(Value::as_array) {
        paths.extend(all.iter().filter_map(Value::as_str).map(str::to_owned));
    }
    paths.sort();
    paths.dedup();
    paths
}

fn merge_library(existing: Option<Value>, incoming: Value) -> Value {
    let mut merged = existing.unwrap_or_else(|| serde_json::json!({}));
    if !merged.is_object() { merged = serde_json::json!({}); }
    if !incoming.is_object() { return merged; }

    let old_buckets = merged.get("buckets").cloned().unwrap_or_else(|| serde_json::json!({}));
    let new_buckets = incoming.get("buckets").cloned().unwrap_or_else(|| serde_json::json!({}));
    let mut years = serde_json::Map::new();
    let mut year_names = std::collections::BTreeSet::new();
    if let Some(map) = old_buckets.get("years").and_then(Value::as_object) {
        year_names.extend(map.keys().cloned());
    }
    if let Some(map) = new_buckets.get("years").and_then(Value::as_object) {
        year_names.extend(map.keys().cloned());
    }
    for year in year_names {
        let mut seen = std::collections::HashSet::new();
        let mut values = Vec::new();
        for source in [&old_buckets, &new_buckets] {
            if let Some(list) = source.pointer(&format!("/years/{}", year)).and_then(Value::as_array) {
                for item in list {
                    if let Some(path) = item.as_str() {
                        if seen.insert(path.to_owned()) { values.push(Value::String(path.to_owned())); }
                    }
                }
            }
        }
        years.insert(year, Value::Array(values));
    }
    let mut buckets = serde_json::Map::new();
    buckets.insert("years".into(), Value::Object(years));
    for key in ["best_shots", "duplicates", "screenshots", "unknown_date"] {
        let mut seen = std::collections::HashSet::new();
        let mut values = Vec::new();
        for source in [&old_buckets, &new_buckets] {
            if let Some(list) = source.get(key).and_then(Value::as_array) {
                for item in list {
                    if let Some(path) = item.as_str() {
                        if seen.insert(path.to_owned()) { values.push(Value::String(path.to_owned())); }
                    }
                }
            }
        }
        buckets.insert(key.into(), Value::Array(values));
    }

    let old_settings = merged.get("_settings").cloned().unwrap_or_else(|| serde_json::json!({}));
    let new_settings = incoming.get("_settings").cloned().unwrap_or_else(|| serde_json::json!({}));
    let mut settings = old_settings.as_object().cloned().unwrap_or_default();
    if let Some(values) = new_settings.as_object() {
        for (key, value) in values { settings.insert(key.clone(), value.clone()); }
    }
    let old_meta = merged.get("_library").cloned().unwrap_or_else(|| serde_json::json!({}));
    let mut roots = old_meta.get("source_roots").and_then(Value::as_array).cloned().unwrap_or_default();
    if let Some(root) = incoming.get("source_root").and_then(Value::as_str) {
        if !roots.iter().any(|v| v.as_str() == Some(root)) { roots.push(Value::String(root.to_owned())); }
    }
    let mut all_photo_paths = std::collections::HashSet::new();
    for source in [&merged, &incoming] {
        if let Some(paths) = source.get("all_photo_paths").and_then(Value::as_array) {
            for path in paths.iter().filter_map(Value::as_str) { all_photo_paths.insert(path.to_owned()); }
        }
    }
    let mut errors = merged.get("errors").and_then(Value::as_array).cloned().unwrap_or_default();
    if let Some(new_errors) = incoming.get("errors").and_then(Value::as_array) {
        for error in new_errors {
            if !errors.iter().any(|existing| existing.get("path") == error.get("path")) {
                errors.push(error.clone());
            }
        }
    }
    let mut photo_records = merged.get("photo_records").and_then(Value::as_object).cloned().unwrap_or_default();
    if let Some(records) = incoming.get("photo_records").and_then(Value::as_object) {
        for (path, record) in records { photo_records.insert(path.clone(), record.clone()); }
    }
    if let Some(object) = merged.as_object_mut() {
        for (key, value) in incoming.as_object().unwrap() {
            if key != "buckets" && key != "photo_records" && key != "_settings" && key != "_library" && key != "_plan_path" {
                object.insert(key.clone(), value.clone());
            }
        }
        object.insert("photo_records".into(), Value::Object(photo_records));
        object.insert("all_photo_paths".into(), Value::Array(all_photo_paths.into_iter().map(Value::String).collect()));
        object.insert("errors".into(), Value::Array(errors));
        object.insert("buckets".into(), Value::Object(buckets));
        object.insert("_settings".into(), Value::Object(settings));
        object.insert("_library".into(), serde_json::json!({
            "version": 1,
            "updated_at": chrono_placeholder_now(),
            "source_roots": roots,
            "photo_count": 0
        }));
    }
    let count = path_list(&merged).len();
    if let Some(meta) = merged.get_mut("_library").and_then(Value::as_object_mut) {
        meta.insert("photo_count".into(), Value::from(count));
    }
    merged
}

// A sortable timestamp without introducing another Rust dependency.
fn chrono_placeholder_now() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs().to_string()).unwrap_or_else(|_| "0".into())
}

fn persist_merged_library(app: &AppHandle, incoming: Value) -> Result<Value, String> {
    let path = library_file(app)?;
    let existing = if path.is_file() {
        let text = fs::read_to_string(&path).map_err(|e| format!("Could not read existing library: {e}"))?;
        Some(serde_json::from_str::<Value>(&text).map_err(|e| format!("Existing library.json is invalid: {e}"))?)
    } else { None };
    let mut merged = merge_library(existing, incoming);
    if let Some(object) = merged.as_object_mut() {
        object.insert("_plan_path".into(), Value::String(path.to_string_lossy().to_string()));
    }
    write_library(&path, &merged)?;
    Ok(merged)
}

#[tauri::command]
fn load_library(app: AppHandle) -> Result<Option<Value>, String> {
    let path = library_file(&app)?;
    if !path.is_file() { return Ok(None); }
    let text = fs::read_to_string(&path).map_err(|e| format!("Could not read saved library: {e}"))?;
    let mut value: Value = serde_json::from_str(&text).map_err(|e| format!("Saved library is invalid JSON: {e}"))?;
    if let Some(object) = value.as_object_mut() {
        object.insert("_plan_path".into(), Value::String(path.to_string_lossy().to_string()));
        let undo_log = app.path().app_data_dir().map_err(|e| e.to_string())?.join("undo_log.json");
        let undo_available = fs::read_to_string(&undo_log).ok()
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .and_then(|value| value.get("moves").and_then(Value::as_array).map(|moves| !moves.is_empty()))
            .unwrap_or(false);
        object.insert("_undo_available".into(), Value::Bool(undo_available));
    }
    for photo in collect_photo_paths(&value) {
        if photo.is_file() {
            app.asset_protocol_scope().allow_file(photo).map_err(|e| format!("Could not grant access to a library photo: {e}"))?;
        }
    }
    Ok(Some(value))
}

#[tauri::command]
fn refresh_photo_preview(app: AppHandle, path: String) -> Result<String, String> {
    let file = PathBuf::from(path.trim()).canonicalize()
        .map_err(|e| format!("Photo file is missing or unavailable: {e}"))?;
    if !file.is_file() {
        return Err("The photo file is no longer present at its saved library location.".into());
    }
    let preview_dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("previews");
    fs::create_dir_all(&preview_dir).map_err(|e| format!("Could not create preview cache: {e}"))?;
    let output = engine_command(&app)?
        .arg("--make-preview").arg(&file)
        .arg("--preview-dir").arg(&preview_dir)
        .output().map_err(|e| format!("Could not start the photo preview engine: {e}"))?;
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr).trim().to_owned();
        return Err(if detail.is_empty() { "The photo engine could not decode this image.".into() } else { detail });
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let event_line = stdout.lines().find(|line| line.contains("preview_path"))
        .ok_or("The photo engine did not return a preview path.")?;
    let event: Value = serde_json::from_str(event_line).map_err(|e| format!("Invalid preview response: {e}"))?;
    let preview = event.get("preview_path").and_then(Value::as_str)
        .ok_or("The photo engine did not return a preview path.")?;
    let preview_file = PathBuf::from(preview).canonicalize()
        .map_err(|e| format!("The generated preview could not be opened: {e}"))?;
    if !preview_file.is_file() { return Err("The generated photo preview is missing.".into()); }
    app.asset_protocol_scope().allow_file(preview_file.clone())
        .map_err(|e| format!("Could not grant access to the generated preview: {e}"))?;
    Ok(preview_file.to_string_lossy().into_owned())
}

fn run_relink_library_paths(app: AppHandle, folder_path: String) -> Result<Value, String> {
    let search_root = PathBuf::from(folder_path.trim()).canonicalize()
        .map_err(|e| format!("Could not open the selected photo folder: {e}"))?;
    if !search_root.is_dir() { return Err("Choose a folder containing your photo backups.".into()); }
    let plan_path = library_file(&app)?;
    if !plan_path.is_file() { return Err("There is no saved photo library to repair.".into()); }
    let output = engine_command(&app)?
        .arg("--relink-library").arg(&plan_path)
        .arg("--search-root").arg(&search_root)
        .output().map_err(|e| format!("Could not start the photo recovery scan: {e}"))?;
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr).trim().to_owned();
        return Err(if detail.is_empty() { "The photo recovery scan failed.".into() } else { detail });
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let line = stdout.lines().find(|line| line.contains("\"remaining_missing\""))
        .ok_or("The photo recovery scan did not return a library update.")?;
    let event: Value = serde_json::from_str(line).map_err(|e| format!("Invalid photo recovery result: {e}"))?;
    let plan = event.get("plan").cloned().ok_or("The photo recovery result did not contain the updated library.")?;
    for path in collect_photo_paths(&plan) {
        if path.is_file() {
            app.asset_protocol_scope().allow_file(path)
                .map_err(|e| format!("Could not grant image access after recovery: {e}"))?;
        }
    }
    Ok(serde_json::json!({
        "plan": plan,
        "relinked": event.get("relinked").and_then(Value::as_u64).unwrap_or(0),
        "remaining_missing": event.get("remaining_missing").and_then(Value::as_u64).unwrap_or(0),
        "ambiguous": event.get("ambiguous").and_then(Value::as_u64).unwrap_or(0),
        "summary": event.get("summary").and_then(Value::as_str)
            .unwrap_or("Photo recovery completed. Check the relinked and remaining-missing counts.")
    }))
}

#[tauri::command]
async fn relink_library_paths(app: AppHandle, folder_path: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || run_relink_library_paths(app, folder_path))
        .await.map_err(|e| format!("Photo recovery task failed: {e}"))?
}

#[tauri::command]
fn save_library(app: AppHandle, mut plan: Value) -> Result<Value, String> {
    let path = library_file(&app)?;
    let count = path_list(&plan).len();
    if let Some(object) = plan.as_object_mut() {
        let meta = object.entry("_library").or_insert_with(|| serde_json::json!({}));
        if !meta.is_object() { *meta = serde_json::json!({}); }
        meta["photo_count"] = Value::from(count);
        meta["updated_at"] = Value::String(chrono_placeholder_now());
    }
    if let Some(object) = plan.as_object_mut() {
        object.insert("_plan_path".into(), Value::String(path.to_string_lossy().to_string()));
    }
    write_library(&path, &plan)?;
    Ok(plan)
}

#[tauri::command]
fn set_backup_destination(app: AppHandle, destination: String) -> Result<Value, String> {
    let path = library_file(&app)?;
    let mut plan: Value = if path.is_file() {
        serde_json::from_str(&fs::read_to_string(&path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?
    } else { serde_json::json!({"buckets":{"years":{},"best_shots":[],"duplicates":[],"screenshots":[]}}) };
    if !plan.is_object() { plan = serde_json::json!({}); }
    if let Some(object) = plan.as_object_mut() {
        let settings = object.entry("_settings").or_insert_with(|| serde_json::json!({}));
        if !settings.is_object() { *settings = serde_json::json!({}); }
        settings["backup_destination"] = Value::String(destination);
        object.insert("_plan_path".into(), Value::String(path.to_string_lossy().to_string()));
    }
    write_library(&path, &plan)?;
    Ok(plan)
}

fn run_folder_copy(app: &AppHandle, source: &str, destination: &str) -> Result<(), String> {
    let source_path = PathBuf::from(source.trim()).canonicalize().map_err(|e| format!("Could not open source folder: {e}"))?;
    let destination_path = PathBuf::from(destination.trim()).canonicalize().map_err(|e| format!("Could not open backup folder: {e}"))?;
    if !source_path.is_dir() || !destination_path.is_dir() { return Err("Source and backup destinations must both be existing folders.".into()); }
    let mut child = engine_command(app)?.arg("--copy-source").arg(&source_path)
        .arg("--destination").arg(&destination_path).arg("--progress-every").arg("1")
        .stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()
        .map_err(|e| format!("Could not start the STOROGRAM photo engine: {e}"))?;
    let stdout = child.stdout.take().ok_or("Could not read copy progress")?;
    let stderr = child.stderr.take().ok_or("Could not read copy diagnostics")?;
    let app_progress = app.clone();
    let reader = thread::spawn(move || {
        for line in BufReader::new(stdout).lines().flatten() {
            if let Ok(payload) = serde_json::from_str::<Value>(&line) { emit_json(&app_progress, "progress_update", payload); }
        }
    });
    let errors = thread::spawn(move || {
        let mut text = String::new();
        for line in BufReader::new(stderr).lines().flatten() { if text.len() < 8000 { text.push_str(&line); text.push('\n'); } }
        text
    });
    let status = child.wait().map_err(|e| e.to_string())?;
    let _ = reader.join();
    let diagnostics = errors.join().unwrap_or_default();
    if !status.success() { return Err(if diagnostics.is_empty() { "Folder backup copy failed.".into() } else { diagnostics }); }
    Ok(())
}

#[tauri::command]
async fn import_and_analyze(app: AppHandle, source_folder: String, destination_folder: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        run_folder_copy(&app, &source_folder, &destination_folder)?;
        run_analysis(app, destination_folder.clone(), Some(destination_folder))
    }).await.map_err(|e| format!("Import task failed: {e}"))?
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![analyze_photos, execute_file_actions, undo_last_sort, load_library, refresh_photo_preview, relink_library_paths, save_library, set_backup_destination, import_and_analyze])
        .run(tauri::generate_context!())
        .expect("error while running STOROGRAM");
}
