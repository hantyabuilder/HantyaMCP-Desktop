mod mcp_manager;

use std::sync::Arc;
use mcp_manager::{
    AppSettings, McpConfig, McpManager, McpServerStatus, McpToolDefinition, ToolExecutionResult,
};
use serde_json::Value;
use tauri::{Manager, RunEvent, State};

pub struct AppState {
    pub mcp_manager: Arc<McpManager>,
}

/// Loads `~/.hantyadesktop/mcp_config.json` (Claude Desktop / Cline compatible format).
#[tauri::command]
async fn load_mcp_config(state: State<'_, AppState>) -> Result<McpConfig, String> {
    state.mcp_manager.load_config().await
}

/// Persists `~/.hantyadesktop/mcp_config.json` safely with pretty formatting.
#[tauri::command]
async fn save_mcp_config(state: State<'_, AppState>, config: McpConfig) -> Result<McpConfig, String> {
    state.mcp_manager.save_config(config).await
}

/// Connects (or restarts) a configured MCP server over stdio or HTTP/SSE.
#[tauri::command]
async fn connect_mcp_server(
    state: State<'_, AppState>,
    server_name: String,
) -> Result<McpServerStatus, String> {
    state.mcp_manager.connect_server(&server_name).await
}

/// Disconnects and kills an active MCP server subprocess or remote session.
#[tauri::command]
async fn disconnect_mcp_server(
    state: State<'_, AppState>,
    server_name: String,
) -> Result<McpServerStatus, String> {
    state.mcp_manager.disconnect_server(&server_name).await
}

/// Restarts a configured MCP server cleanly.
#[tauri::command]
async fn restart_mcp_server(
    state: State<'_, AppState>,
    server_name: String,
) -> Result<McpServerStatus, String> {
    state.mcp_manager.restart_server(&server_name).await
}

/// Returns current connection statuses across all configured MCP servers.
#[tauri::command]
async fn get_mcp_server_statuses(
    state: State<'_, AppState>,
) -> Result<Vec<McpServerStatus>, String> {
    Ok(state.mcp_manager.get_statuses().await)
}

/// Lists all tools exposed by every currently connected MCP server.
#[tauri::command]
async fn list_available_tools(
    state: State<'_, AppState>,
) -> Result<Vec<McpToolDefinition>, String> {
    Ok(state.mcp_manager.list_all_tools().await)
}

/// Executes a tool on a connected MCP server and returns the structured JSON result.
#[tauri::command]
async fn execute_mcp_tool(
    state: State<'_, AppState>,
    server_name: String,
    tool_name: String,
    arguments: Value,
) -> Result<ToolExecutionResult, String> {
    state
        .mcp_manager
        .execute_tool(&server_name, &tool_name, arguments)
        .await
}

/// Returns the resolved filesystem path of `~/.hantyadesktop/mcp_config.json`.
#[tauri::command]
fn get_mcp_config_path(state: State<'_, AppState>) -> Result<String, String> {
    state
        .mcp_manager
        .config_path()
        .map(|p| p.to_string_lossy().to_string())
}

/// Loads local desktop LLM settings from `~/.hantyadesktop/settings.json`.
#[tauri::command]
async fn load_app_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    state.mcp_manager.load_settings().await
}

/// Saves local desktop LLM settings to `~/.hantyadesktop/settings.json`.
#[tauri::command]
async fn save_app_settings(
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    state.mcp_manager.save_settings(settings).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mcp_manager = Arc::new(McpManager::new());
    let shutdown_manager = Arc::clone(&mcp_manager);

    let app = tauri::Builder::default()
        .manage(AppState { mcp_manager })
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_mcp_config,
            save_mcp_config,
            connect_mcp_server,
            disconnect_mcp_server,
            restart_mcp_server,
            get_mcp_server_statuses,
            list_available_tools,
            execute_mcp_tool,
            get_mcp_config_path,
            load_app_settings,
            save_app_settings
        ])
        .build(tauri::generate_context!())
        .expect("error while building HantyaMCP Desktop application");

    app.run(move |_app_handle, event| {
        if let RunEvent::ExitRequested { .. } | RunEvent::Exit = event {
            let mgr = Arc::clone(&shutdown_manager);
            tauri::async_runtime::block_on(async move {
                mgr.shutdown_all().await;
            });
        }
    });
}
