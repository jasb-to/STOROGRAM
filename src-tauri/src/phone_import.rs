//! Cross-platform phone import provider boundary.
//!
//! The React UI must only call the Tauri commands exposed by this module.
//! Device protocols belong in native helpers (ImageCaptureCore on macOS;
//! Windows Portable Devices on Windows). The helper protocol is newline-delimited
//! JSON so progress and device enumeration remain streamable and cancellable.
//!
//! This module is intentionally a contract only until the native helpers are
//! present and packaged for each target. It must not report a device as supported
//! merely because the host OS is macOS or Windows.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhoneDevice {
    pub id: String,
    pub name: String,
    pub manufacturer: Option<String>,
    pub model: Option<String>,
    pub transport: String,
    pub device_kind: String,
    pub state: String,
    pub help: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhoneMediaItem {
    pub id: String,
    pub name: String,
    pub media_type: String,
    pub size_bytes: Option<u64>,
    pub captured_at: Option<String>,
    pub relative_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum PhoneImportEvent {
    Device { device: PhoneDevice },
    Item { item: PhoneMediaItem },
    Progress { completed: u64, total: Option<u64>, current_name: Option<String> },
    FileComplete { item_id: String, destination: String, size_bytes: u64 },
    FileError { item_id: String, message: String, retryable: bool },
    Complete { copied: u64, skipped: u64, failed: u64 },
    Error { code: String, message: String, action: Option<String> },
}

// Safety invariants for every platform adapter:
// - expose read-only enumeration and download operations only;
// - stream bytes to a .part file in the chosen destination;
// - reject traversal, absolute paths and symlink escapes from device paths;
// - verify transfer length before atomic finalization;
// - never expose delete, rename-on-device, or write-to-device operations;
// - propagate cancellation and device disconnects without marking partial files complete.