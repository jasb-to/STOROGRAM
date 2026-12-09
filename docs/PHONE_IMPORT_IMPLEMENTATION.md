# Final planned feature: direct phone import

This is the final planned product feature. After it is complete, the product scope is frozen: remaining work is bug fixing, compatibility testing, packaging, privacy/security review, and release preparation. Do not add unrelated features.

## Required support matrix

| Host computer | Phone | Native transport |
|---|---|---|
| macOS | iPhone | Apple's ImageCaptureCore camera/device APIs |
| macOS | Android | USB MTP/PTP; use a supported native transport and handle macOS device-claim conflicts explicitly |
| Windows 10/11 | iPhone | Windows Portable Devices (WPD)/PTP, with Apple device driver/support prerequisites clearly detected and explained |
| Windows 10/11 | Android | Windows Portable Devices (WPD)/MTP |

The current Tauri folder picker is not a phone transport and must remain as a fallback.

## User experience

Add one entry point, **Import from Phone**, beside the existing folder import. It must:
1. Explain cable, unlock, and Trust/Allow steps in plain language.
2. Discover connected devices and show make/model where the OS provides it.
3. Let the user browse photo/video items and select all or individual items.
4. Show file name, type, size and capture date when available.
5. Copy selected items to a user-chosen destination, preserving safe relative folder structure where available.
6. Never delete, move, rename, or modify anything on the phone.
7. Write to temporary `.part` files and atomically rename only after a successful transfer; verify size and preferably a cryptographic hash where practical.
8. Skip byte-identical existing destination files; never overwrite a different file. Resolve collisions with a safe numbered filename.
9. Support cancellation and per-file retry/skip. Interrupted transfers must not appear as completed imports.
10. Feed the copied destination folder into the existing analysis/library pipeline only after the copy has completed.
11. Support video formats in phone transfer, while preserving the current photo-analysis engine's supported-format boundary. Videos are imported and retained; do not claim video analysis/classification unless implemented separately.

## Native implementation boundary

Keep device-specific code behind a small Rust provider interface. Do not put USB protocol logic in React.

- macOS iPhone: a small Swift helper using ImageCaptureCore, invoked by the Rust bridge. It should emit structured JSON lines for device enumeration, item enumeration, progress and completion. Do not automate the Image Capture GUI or kill/disable `ptpcamerad`.
- Windows iPhone: WPD/PTP device enumeration and content transfer. Detect missing/untrusted/locked-device states and report actionable guidance. Do not assume iPhone behaves exactly like Android MTP.
- Windows Android: WPD/MTP.
- macOS Android: evaluate a maintained MTP implementation and its interaction with Apple's `ptpcamerad`. Do not instruct users to disable system daemons or require Terminal commands as the normal workflow. If macOS currently claims the USB interface, surface a clear supported fallback rather than silently hanging.

The existing folder import remains available on every platform.

## Safety and data integrity

- Read-only access to phone contents. No delete or edit commands are part of this feature.
- Copy into a staging area under the selected destination, verify the copy, then atomically finalize.
- Validate destination paths and reject destinations inside source-like virtual paths; guard against path traversal and duplicate names.
- Never pass untrusted phone filenames directly into paths without sanitization.
- Do not load whole videos into memory; stream transfers.
- All USB operations need timeouts, cancellation, clear device-disconnected handling, and bounded retries.
- Do not claim a platform/device combination works until tested on physical hardware.

## Acceptance test matrix

Test on physical devices, not only mocks:
- macOS current supported release + at least one iPhone and one Android phone.
- Windows 10 and Windows 11 + at least one iPhone and one Android phone.
- Locked phone, phone not trusted, unsupported cable/charge-only cable, phone disconnect during enumeration, disconnect during transfer, duplicate filenames, low disk space, large video, HEIC photo, Live Photo pair, mixed selected items, cancel midway, retry after failure.
- Confirm originals remain on each phone and incomplete files are not presented as imported.
- Confirm copied photos flow into existing analysis and the persistent library; copied videos remain safely stored and are clearly counted as imported but not photo-analysed.

## Release gate

The feature is not complete merely because the frontend compiles. It is complete only after:
- macOS and Windows native builds compile;
- physical-device acceptance tests pass for all four combinations;
- all failure states are handled without data loss;
- packaging includes every required native helper/runtime and documents any OS driver prerequisite.