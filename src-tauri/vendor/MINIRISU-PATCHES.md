# vendor/tauri: Tauri 2.13.0 with one MINIRisu fix

Source: the crates.io package `tauri` 2.13.0, unchanged except the files below.
`src-tauri/Cargo.toml` points Cargo at it with `[patch.crates-io]`.

## Plugin commands no longer hold the plugin store lock while they run

Files: `src/plugin.rs`, `src/manager/mod.rs`

**Problem (seen on the phone, from the ANR thread dump):**
- JavaBridge (IPC) thread: `run_plugin_invoke_handler` locks the plugin store and runs a
  plugin-fs command. The command resolves its `$APPDATA` scope, which on Android calls
  `run_mobile_plugin` and waits for the main thread.
- Main thread: `wry onPageLoaded` -> Tauri page load hook -> locks the plugin store -> waits.
- Each waits for the other: the app freezes on launch ("not responding"). Whether it happens
  depends on timing, which is why some builds seemed to work.
- Upstream issue: https://github.com/tauri-apps/tauri/issues/14694 (not fixed in 2.13.0).

**Fix:** `TauriPlugin` keeps its command handler in an `Arc`. `Plugin::shared_invoke_handler`
hands it out, and `AppManager::run_plugin_invoke_handler` releases the store lock before
calling it. Plugins without a shareable handler still run under the lock as before.

**Checked with** a probe app (`tauri::test` mock runtime) whose plugin command waits for another
thread to take the plugin store lock: original 2.13.0 -> the other thread is blocked;
patched -> it gets the lock at once.

## Updating Tauri

When moving to a newer Tauri, check whether upstream fixed issue 14694. If not, copy the new
crate here and re-apply the change above (search for "MINIRisu patch").
