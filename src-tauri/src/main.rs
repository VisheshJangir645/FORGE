#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{Manager, RunEvent};
use tauri_plugin_shell::process::CommandChild;
use tauri_plugin_shell::ShellExt;

struct BridgeState {
    child: Mutex<Option<CommandChild>>,
    pid: Mutex<Option<u32>>,
}

fn discovery_file_path() -> Option<PathBuf> {
    if let Ok(custom) = std::env::var("FORGE_HOME").or_else(|_| std::env::var("CODE_ASSISTANT_HOME")) {
        if !custom.trim().is_empty() {
            return Some(PathBuf::from(custom).join("server.json"));
        }
    }
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(|home| PathBuf::from(home).join(".forge").join("server.json"))
}

fn cleanup_discovery_if_owned(expected_pid: Option<u32>) {
    let Some(pid) = expected_pid else { return };
    let Some(path) = discovery_file_path() else { return };
    if let Ok(content) = fs::read_to_string(&path) {
        if content.contains(&format!("\"pid\": {}", pid))
            || content.contains(&format!("\"pid\":{}", pid))
        {
            let _ = fs::remove_file(path);
        }
    }
}

#[derive(serde::Serialize)]
struct BridgeClientConfig {
    url: String,
    token: String,
}

#[tauri::command]
fn get_bridge_config() -> Option<BridgeClientConfig> {
    let path = discovery_file_path()?;
    let content = fs::read_to_string(path).ok()?;
    let data: serde_json::Value = serde_json::from_str(&content).ok()?;
    let port = data.get("port")?.as_u64()?;
    let host = data.get("host").and_then(|v| v.as_str()).unwrap_or("127.0.0.1");
    let token = data.get("token").and_then(|v| v.as_str()).unwrap_or("").to_string();
    Some(BridgeClientConfig {
        url: format!("http://{host}:{port}"),
        token,
    })
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![get_bridge_config])
        .manage(BridgeState {
            child: Mutex::new(None),
            pid: Mutex::new(None),
        })
        .setup(|app| {
            match app.shell().sidecar("bridge").and_then(|cmd| cmd.spawn()) {
                Ok((_rx, child)) => {
                    let child_pid = child.pid();
                    let state = app.state::<BridgeState>();
                    if let Ok(mut guard) = state.child.lock() {
                        *guard = Some(child);
                    }
                    if let Ok(mut pid_guard) = state.pid.lock() {
                        *pid_guard = Some(child_pid);
                    };
                }
                Err(err) => {
                    eprintln!("[FORGE] Bridge sidecar failed to start (non-fatal): {err}");
                }
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building FORGE");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            let state = app_handle.state::<BridgeState>();
            let child_pid = state.pid.lock().ok().and_then(|mut g| g.take());
            if let Ok(mut guard) = state.child.lock() {
                if let Some(child) = guard.take() {
                    let _ = child.kill();
                }
            }
            cleanup_discovery_if_owned(child_pid);
        }
    });
}
