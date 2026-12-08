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

    for key in ["best_shots", "duplicates", "screenshots"] {
        if let Some(files) = buckets.get(key).and_then(Value::as_array) {
            paths.extend(files.iter().filter_map(Value::as_str).map(PathBuf::from));
        }
    }

    paths.sort();
    paths.dedup();
    paths
}

fn run_analysis(app: AppHandle, folder_path: String) -> Result<Value, String> {
    let folder = PathBuf::from(folder_path.trim()).canonicalize()
        .map_err(|e| format!("Could not open selected folder: {e}"))?;
    if !folder.is_dir() {
        return Err("The selected path is not a folder.".into());
    }

    // Development bridge: resolve the Python engine from the repository.
    // For packaged builds, bundle the engine and its Python runtime as a Tauri sidecar.
    let project_root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .ok_or("Could not resolve the project root")?;
    let engine = project_root.join("engine").join("engine.py");
    if !engine.is_file() {
        return Err(format!("Python engine not found at {}", engine.display()));
    }

    let cache_dir = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&cache_dir).map_err(|e| format!("Could not create app cache: {e}"))?;
    let output_path = cache_dir.join("sort_plan.json");
    let python = std::env::var("STOROGRAM_PYTHON").unwrap_or_else(|_| {
        if cfg!(windows) { "python".into() } else { "python3".into() }
    });

    let mut child = Command::new(&python)
        .arg(&engine)
        .arg(&folder)
        .arg("--output")
        .arg(&output_path)
        .arg("--progress-every")
        .arg("1")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Could not start Python ({python}): {e}. Install Python and engine/requirements.txt."))?;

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

    // Explicitly allow only the photo files returned by this analysis through
    // Tauri's asset protocol. This avoids granting blanket filesystem access.
    for path in collect_photo_paths(&plan) {
        if path.is_file() {
            app.asset_protocol_scope()
                .allow_file(path)
                .map_err(|e| format!("Could not grant image access: {e}"))?;
        }
    }

    let mut frontend_plan = plan.clone();
    if let Some(object) = frontend_plan.as_object_mut() {
        object.insert("_plan_path".into(), Value::String(output_path.to_string_lossy().to_string()));
    }
    emit_json(&app, "analysis_complete", frontend_plan.clone());
    Ok(frontend_plan)
}

#[tauri::command]
async fn analyze_photos(app: AppHandle, folder_path: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || run_analysis(app, folder_path))
        .await
        .map_err(|e| format!("Analysis task failed: {e}"))?
}


fn run_file_actions(
    app: AppHandle,
    action_type: String,
    plan_path: String,
    destination: String,
) -> Result<Value, String> {
    if action_type != "move_years" && action_type != "trash_duplicates" {
        return Err("Unsupported file action.".into());
    }

    let plan = PathBuf::from(plan_path.trim()).canonicalize()
        .map_err(|e| format!("Could not open the reviewed sort plan: {e}"))?;
    if !plan.is_file() {
        return Err("The reviewed sort plan is not a file.".into());
    }

    let destination_path = if action_type == "move_years" {
        let path = PathBuf::from(destination.trim()).canonicalize()
            .map_err(|e| format!("Could not open the selected destination folder: {e}"))?;
        if !path.is_dir() {
            return Err("The selected destination is not a folder.".into());
        }
        path
    } else {
        PathBuf::new()
    };

    let project_root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .ok_or("Could not resolve the project root")?;
    let engine = project_root.join("engine").join("engine.py");
    if !engine.is_file() {
        return Err(format!("Python engine not found at {}", engine.display()));
    }
    let python = std::env::var("STOROGRAM_PYTHON").unwrap_or_else(|_| {
        if cfg!(windows) { "python".into() } else { "python3".into() }
    });

    let mut command = Command::new(&python);
    command.arg(&engine)
        .arg("--action").arg(&action_type)
        .arg("--plan").arg(&plan)
        .arg("--progress-every").arg("10");
    if action_type == "move_years" {
        command.arg("--destination").arg(&destination_path);
    }
    let mut child = command.stdout(Stdio::piped()).stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Could not start Python ({python}): {e}. Install Python and engine/requirements.txt."))?;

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
        object.insert("action_type".into(), Value::String(action_type));
        object.insert("destination".into(), Value::String(destination_path.to_string_lossy().to_string()));
    }
    emit_json(&app, "action_complete", summary.clone());
    Ok(summary)
}

#[tauri::command]
async fn execute_file_actions(
    app: AppHandle,
    action_type: String,
    plan_path: String,
    destination: String,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || run_file_actions(app, action_type, plan_path, destination))
        .await
        .map_err(|e| format!("File action task failed: {e}"))?
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![analyze_photos, execute_file_actions])
        .run(tauri::generate_context!())
        .expect("error while running STOROGRAM");
}
