use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use chrono::Utc;
use futures_util::StreamExt;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue, ACCEPT, CONTENT_TYPE};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::{oneshot, Mutex, RwLock};
use tokio::time::timeout;

const CONFIG_DIR_NAME: &str = ".hantyadesktop";
const CONFIG_FILE_NAME: &str = "mcp_config.json";
const SETTINGS_FILE_NAME: &str = "settings.json";
const PROTOCOL_VERSION: &str = "2024-11-05";
const RPC_TIMEOUT_SECS: u64 = 30;
const STDERR_RING_LIMIT: usize = 30;

/// Claude Desktop / Cline 100%-compatible configuration file schema.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct McpConfig {
    #[serde(rename = "mcpServers", default)]
    pub mcp_servers: BTreeMap<String, McpServerEntry>,
}

/// Entry definition supporting both local `stdio` servers and remote `http`/`sse` servers.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpServerEntry {
    /// Executable command for stdio transport (e.g. `uv`, `python`, `npx`, `node`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    /// Argument list passed directly without invoking a shell.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub args: Vec<String>,
    /// Environment variables passed to the spawned subprocess.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub env: BTreeMap<String, String>,
    /// Remote MCP endpoint URL for HTTP/SSE transport.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    /// Optional explicit transport hint: "stdio", "http", or "sse".
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transport: Option<String>,
    /// Optional HTTP headers (e.g. Authorization) for remote MCP servers.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub headers: BTreeMap<String, String>,
    /// Optional toggle stored by HantyaMCP Desktop.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub disabled: Option<bool>,
    /// Optional human-readable description.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

impl McpServerEntry {
    pub fn resolved_transport(&self) -> &'static str {
        if let Some(t) = self.transport.as_deref() {
            match t.to_ascii_lowercase().as_str() {
                "sse" => return "sse",
                "http" | "streamable-http" => return "http",
                "stdio" => return "stdio",
                _ => {}
            }
        }
        if self.url.is_some() && self.command.is_none() {
            "http"
        } else {
            "stdio"
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpToolDefinition {
    pub server_name: String,
    pub name: String,
    pub description: String,
    pub input_schema: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerStatus {
    pub name: String,
    pub transport: String,
    pub status: String, // "connected" | "disconnected" | "connecting" | "error"
    pub tool_count: usize,
    pub error: Option<String>,
    pub protocol_version: Option<String>,
    pub last_connected_at: Option<String>,
    pub command_preview: String,
    pub stderr_tail: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolExecutionResult {
    pub server_name: String,
    pub tool_name: String,
    pub success: bool,
    pub duration_ms: u64,
    pub output: Value,
    pub is_error: bool,
    pub raw_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub provider: String, // "gemini" | "local"
    pub gemini_model: String,
    pub gemini_api_key: Option<String>,
    pub local_base_url: String,
    pub local_model: String,
    pub local_api_key: Option<String>,
    pub max_tool_steps: usize,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            provider: "gemini".to_string(),
            gemini_model: "gemini-2.5-flash".to_string(),
            gemini_api_key: None,
            local_base_url: "http://localhost:8080/v1".to_string(),
            local_model: "llama-3.1-8b-instruct".to_string(),
            local_api_key: None,
            max_tool_steps: 8,
        }
    }
}

type PendingMap = Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>>;

struct StdioSession {
    child: Arc<Mutex<Child>>,
    stdin: Arc<Mutex<ChildStdin>>,
    pending: PendingMap,
    next_id: AtomicU64,
    stderr_logs: Arc<RwLock<Vec<String>>>,
}

impl StdioSession {
    async fn send_request(&self, method: &str, params: Value) -> Result<Value, String> {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = oneshot::channel();

        {
            let mut pending = self.pending.lock().await;
            pending.insert(id, tx);
        }

        let payload = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        });

        let line = format!(
            "{}\n",
            serde_json::to_string(&payload).map_err(|e| format!("Serialize error: {e}"))?
        );

        {
            let mut stdin = self.stdin.lock().await;
            if let Err(e) = stdin.write_all(line.as_bytes()).await {
                let mut pending = self.pending.lock().await;
                pending.remove(&id);
                return Err(format!("Failed writing to MCP stdin: {e}"));
            }
            if let Err(e) = stdin.flush().await {
                let mut pending = self.pending.lock().await;
                pending.remove(&id);
                return Err(format!("Failed flushing MCP stdin: {e}"));
            }
        }

        match timeout(Duration::from_secs(RPC_TIMEOUT_SECS), rx).await {
            Ok(Ok(res)) => res,
            Ok(Err(_)) => Err("MCP server closed stdout before sending response".to_string()),
            Err(_) => {
                let mut pending = self.pending.lock().await;
                pending.remove(&id);
                Err(format!(
                    "MCP request '{method}' timed out after {RPC_TIMEOUT_SECS}s"
                ))
            }
        }
    }

    async fn send_notification(&self, method: &str, params: Value) -> Result<(), String> {
        let payload = json!({
            "jsonrpc": "2.0",
            "method": method,
            "params": params,
        });
        let line = format!(
            "{}\n",
            serde_json::to_string(&payload).map_err(|e| format!("Serialize error: {e}"))?
        );

        let mut stdin = self.stdin.lock().await;
        stdin
            .write_all(line.as_bytes())
            .await
            .map_err(|e| format!("Failed writing notification to MCP stdin: {e}"))?;
        stdin
            .flush()
            .await
            .map_err(|e| format!("Failed flushing notification to MCP stdin: {e}"))?;
        Ok(())
    }

    async fn shutdown(&self) {
        let mut child = self.child.lock().await;
        let _ = child.kill().await;
        let _ = child.wait().await;
        let mut pending = self.pending.lock().await;
        for (_, sender) in pending.drain() {
            let _ = sender.send(Err("MCP server disconnected".to_string()));
        }
    }
}

struct HttpSession {
    client: reqwest::Client,
    endpoint_url: String,
    headers: HeaderMap,
    next_id: AtomicU64,
    session_id: Arc<RwLock<Option<String>>>,
}

impl HttpSession {
    async fn send_request(&self, method: &str, params: Value) -> Result<Value, String> {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let payload = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        });

        let mut req = self
            .client
            .post(&self.endpoint_url)
            .headers(self.headers.clone())
            .header(CONTENT_TYPE, "application/json")
            .header(ACCEPT, "application/json, text/event-stream")
            .json(&payload);

        if let Some(sid) = self.session_id.read().await.clone() {
            req = req.header("mcp-session-id", sid);
        }

        let resp = timeout(Duration::from_secs(RPC_TIMEOUT_SECS), req.send())
            .await
            .map_err(|_| format!("Remote MCP request '{method}' timed out"))?
            .map_err(|e| format!("Remote MCP HTTP error: {e}"))?;

        if let Some(new_sid) = resp
            .headers()
            .get("mcp-session-id")
            .and_then(|v| v.to_str().ok())
        {
            *self.session_id.write().await = Some(new_sid.to_string());
        }

        let status = resp.status();
        let content_type = resp
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_ascii_lowercase();

        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            return Err(format!("Remote MCP returned HTTP {status}: {body}"));
        }

        let rpc_value: Value = if content_type.contains("text/event-stream") {
            parse_sse_json_rpc_response(resp, id).await?
        } else {
            resp.json()
                .await
                .map_err(|e| format!("Invalid JSON response from remote MCP: {e}"))?
        };

        if let Some(err) = rpc_value.get("error") {
            return Err(format!("MCP RPC error: {err}"));
        }

        Ok(rpc_value.get("result").cloned().unwrap_or(Value::Null))
    }

    async fn send_notification(&self, method: &str, params: Value) -> Result<(), String> {
        let payload = json!({
            "jsonrpc": "2.0",
            "method": method,
            "params": params,
        });

        let mut req = self
            .client
            .post(&self.endpoint_url)
            .headers(self.headers.clone())
            .header(CONTENT_TYPE, "application/json")
            .json(&payload);

        if let Some(sid) = self.session_id.read().await.clone() {
            req = req.header("mcp-session-id", sid);
        }

        let _ = timeout(Duration::from_secs(10), req.send()).await;
        Ok(())
    }
}

async fn parse_sse_json_rpc_response(
    resp: reqwest::Response,
    expected_id: u64,
) -> Result<Value, String> {
    let mut stream = resp.bytes_stream();
    let mut buffer = String::new();

    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| format!("SSE stream read error: {e}"))?;
        buffer.push_str(&String::from_utf8_lossy(&bytes));

        while let Some(idx) = buffer.find("\n\n") {
            let block = buffer[..idx].to_string();
            buffer = buffer[idx + 2..].to_string();

            let mut data_lines = Vec::new();
            for line in block.lines() {
                let trimmed = line.trim();
                if let Some(rest) = trimmed.strip_prefix("data:") {
                    data_lines.push(rest.trim());
                }
            }
            if data_lines.is_empty() {
                continue;
            }
            let joined = data_lines.join("\n");
            if let Ok(parsed) = serde_json::from_str::<Value>(&joined) {
                if parsed.get("id").and_then(|v| v.as_u64()) == Some(expected_id)
                    || parsed.get("result").is_some()
                    || parsed.get("error").is_some()
                {
                    return Ok(parsed);
                }
            }
        }
    }

    Err("SSE stream closed before matching JSON-RPC response arrived".to_string())
}

enum ActiveSession {
    Stdio(Arc<StdioSession>),
    Http(Arc<HttpSession>),
}

impl ActiveSession {
    async fn send_request(&self, method: &str, params: Value) -> Result<Value, String> {
        match self {
            Self::Stdio(s) => s.send_request(method, params).await,
            Self::Http(h) => h.send_request(method, params).await,
        }
    }

    async fn send_notification(&self, method: &str, params: Value) -> Result<(), String> {
        match self {
            Self::Stdio(s) => s.send_notification(method, params).await,
            Self::Http(h) => h.send_notification(method, params).await,
        }
    }

    async fn stderr_tail(&self) -> Vec<String> {
        match self {
            Self::Stdio(s) => s.stderr_logs.read().await.clone(),
            Self::Http(_) => Vec::new(),
        }
    }

    async fn shutdown(&self) {
        if let Self::Stdio(s) = self {
            s.shutdown().await;
        }
    }
}

struct ConnectedServer {
    session: ActiveSession,
    tools: Vec<McpToolDefinition>,
    protocol_version: Option<String>,
    connected_at: String,
}

pub struct McpManager {
    config_cache: RwLock<McpConfig>,
    connected: RwLock<HashMap<String, ConnectedServer>>,
    errors: RwLock<HashMap<String, String>>,
}

impl McpManager {
    pub fn new() -> Self {
        Self {
            config_cache: RwLock::new(McpConfig::default()),
            connected: RwLock::new(HashMap::new()),
            errors: RwLock::new(HashMap::new()),
        }
    }

    pub fn config_dir(&self) -> Result<PathBuf, String> {
        let home = dirs::home_dir().ok_or_else(|| "Unable to resolve user home directory".to_string())?;
        Ok(home.join(CONFIG_DIR_NAME))
    }

    pub fn config_path(&self) -> Result<PathBuf, String> {
        Ok(self.config_dir()?.join(CONFIG_FILE_NAME))
    }

    pub fn settings_path(&self) -> Result<PathBuf, String> {
        Ok(self.config_dir()?.join(SETTINGS_FILE_NAME))
    }

    async fn ensure_config_dir(&self) -> Result<PathBuf, String> {
        let dir = self.config_dir()?;
        if !dir.exists() {
            tokio::fs::create_dir_all(&dir)
                .await
                .map_err(|e| format!("Failed to create config directory {}: {e}", dir.display()))?;
        }
        Ok(dir)
    }

    pub async fn load_config(&self) -> Result<McpConfig, String> {
        let dir = self.ensure_config_dir().await?;
        let path = dir.join(CONFIG_FILE_NAME);

        if !path.exists() {
            let default_cfg = McpConfig::default();
            let serialized = serde_json::to_string_pretty(&default_cfg)
                .map_err(|e| format!("Failed to serialize default config: {e}"))?;
            tokio::fs::write(&path, serialized)
                .await
                .map_err(|e| format!("Failed to write default config: {e}"))?;
            *self.config_cache.write().await = default_cfg.clone();
            return Ok(default_cfg);
        }

        let content = tokio::fs::read_to_string(&path)
            .await
            .map_err(|e| format!("Failed to read {}: {e}", path.display()))?;

        let parsed: McpConfig = serde_json::from_str(&content)
            .map_err(|e| format!("Invalid JSON in {}: {e}", path.display()))?;

        *self.config_cache.write().await = parsed.clone();
        Ok(parsed)
    }

    pub async fn save_config(&self, config: McpConfig) -> Result<McpConfig, String> {
        for (name, entry) in &config.mcp_servers {
            validate_server_name(name)?;
            validate_server_entry(entry)?;
        }

        let dir = self.ensure_config_dir().await?;
        let path = dir.join(CONFIG_FILE_NAME);
        let serialized = serde_json::to_string_pretty(&config)
            .map_err(|e| format!("Failed to serialize config: {e}"))?;

        tokio::fs::write(&path, serialized)
            .await
            .map_err(|e| format!("Failed to write {}: {e}", path.display()))?;

        // Clean up any removed servers that are still running
        let removed_names: Vec<String> = {
            let active = self.connected.read().await;
            active
                .keys()
                .filter(|k| !config.mcp_servers.contains_key(*k))
                .cloned()
                .collect()
        };
        for name in removed_names {
            let _ = self.disconnect_server(&name).await;
        }

        *self.config_cache.write().await = config.clone();
        Ok(config)
    }

    pub async fn load_settings(&self) -> Result<AppSettings, String> {
        let dir = self.ensure_config_dir().await?;
        let path = dir.join(SETTINGS_FILE_NAME);

        if !path.exists() {
            return Ok(AppSettings::default());
        }

        let raw = tokio::fs::read_to_string(&path)
            .await
            .map_err(|e| format!("Failed to read settings: {e}"))?;
        serde_json::from_str(&raw).map_err(|e| format!("Invalid settings JSON: {e}"))
    }

    pub async fn save_settings(&self, settings: AppSettings) -> Result<AppSettings, String> {
        let dir = self.ensure_config_dir().await?;
        let path = dir.join(SETTINGS_FILE_NAME);
        let raw = serde_json::to_string_pretty(&settings)
            .map_err(|e| format!("Failed to serialize settings: {e}"))?;
        tokio::fs::write(&path, raw)
            .await
            .map_err(|e| format!("Failed to write settings: {e}"))?;
        Ok(settings)
    }

    pub async fn connect_server(&self, server_name: &str) -> Result<McpServerStatus, String> {
        validate_server_name(server_name)?;
        let config = self.load_config().await?;
        let entry = config
            .mcp_servers
            .get(server_name)
            .cloned()
            .ok_or_else(|| format!("MCP server '{server_name}' not found in mcp_config.json"))?;

        validate_server_entry(&entry)?;

        // Gracefully close any existing session for this server first
        self.disconnect_internal(server_name).await;
        self.errors.write().await.remove(server_name);

        let transport = entry.resolved_transport();
        let session_res = match transport {
            "stdio" => spawn_stdio_session(server_name, &entry).await,
            "http" | "sse" => create_http_session(&entry).await,
            other => Err(format!("Unsupported MCP transport: {other}")),
        };

        let session = match session_res {
            Ok(s) => s,
            Err(err) => {
                self.errors
                    .write()
                    .await
                    .insert(server_name.to_string(), err.clone());
                return Ok(build_status(server_name, &entry, None, Some(err)));
            }
        };

        // MCP JSON-RPC 2.0 initialize handshake
        let init_result = session
            .send_request(
                "initialize",
                json!({
                    "protocolVersion": PROTOCOL_VERSION,
                    "capabilities": {
                        "tools": { "listChanged": false }
                    },
                    "clientInfo": {
                        "name": "HantyaMCP Desktop",
                        "version": "1.0.0"
                    }
                }),
            )
            .await;

        let init_value = match init_result {
            Ok(v) => v,
            Err(err) => {
                session.shutdown().await;
                let logs = session.stderr_tail().await;
                let detailed = if logs.is_empty() {
                    err
                } else {
                    format!("{err} | stderr: {}", logs.join(" / "))
                };
                self.errors
                    .write()
                    .await
                    .insert(server_name.to_string(), detailed.clone());
                return Ok(build_status(server_name, &entry, None, Some(detailed)));
            }
        };

        let protocol_version = init_value
            .get("protocolVersion")
            .and_then(|v| v.as_str())
            .map(ToString::to_string);

        let _ = session
            .send_notification("notifications/initialized", json!({}))
            .await;

        // Discover available tools
        let tools_res = session.send_request("tools/list", json!({})).await;
        let tools_value = match tools_res {
            Ok(v) => v,
            Err(err) => {
                session.shutdown().await;
                self.errors
                    .write()
                    .await
                    .insert(server_name.to_string(), err.clone());
                return Ok(build_status(server_name, &entry, None, Some(err)));
            }
        };

        let parsed_tools = extract_tools(server_name, &tools_value);
        let connected_server = ConnectedServer {
            session,
            tools: parsed_tools,
            protocol_version,
            connected_at: Utc::now().to_rfc3339(),
        };

        self.connected
            .write()
            .await
            .insert(server_name.to_string(), connected_server);

        let active_guard = self.connected.read().await;
        Ok(build_status(
            server_name,
            &entry,
            active_guard.get(server_name),
            None,
        ))
    }

    pub async fn disconnect_server(&self, server_name: &str) -> Result<McpServerStatus, String> {
        self.disconnect_internal(server_name).await;
        self.errors.write().await.remove(server_name);

        let cfg = self.config_cache.read().await;
        let entry = cfg
            .mcp_servers
            .get(server_name)
            .cloned()
            .unwrap_or(McpServerEntry {
                command: None,
                args: Vec::new(),
                env: BTreeMap::new(),
                url: None,
                transport: None,
                headers: BTreeMap::new(),
                disabled: None,
                description: None,
            });

        Ok(build_status(server_name, &entry, None, None))
    }

    pub async fn restart_server(&self, server_name: &str) -> Result<McpServerStatus, String> {
        self.disconnect_internal(server_name).await;
        self.connect_server(server_name).await
    }

    async fn disconnect_internal(&self, server_name: &str) {
        let removed = self.connected.write().await.remove(server_name);
        if let Some(conn) = removed {
            conn.session.shutdown().await;
        }
    }

    pub async fn get_statuses(&self) -> Vec<McpServerStatus> {
        let cfg = self.config_cache.read().await;
        let connected = self.connected.read().await;
        let errors = self.errors.read().await;

        cfg.mcp_servers
            .iter()
            .map(|(name, entry)| {
                build_status(
                    name,
                    entry,
                    connected.get(name),
                    errors.get(name).cloned(),
                )
            })
            .collect()
    }

    pub async fn list_all_tools(&self) -> Vec<McpToolDefinition> {
        let connected = self.connected.read().await;
        let mut all = Vec::new();
        let mut keys: Vec<&String> = connected.keys().collect();
        keys.sort();
        for key in keys {
            if let Some(server) = connected.get(key) {
                all.extend(server.tools.clone());
            }
        }
        all
    }

    pub async fn execute_tool(
        &self,
        server_name: &str,
        tool_name: &str,
        arguments: Value,
    ) -> Result<ToolExecutionResult, String> {
        let start = Instant::now();
        let result = {
            let connected = self.connected.read().await;
            let server = connected
                .get(server_name)
                .ok_or_else(|| format!("MCP server '{server_name}' is not connected"))?;
            server
                .session
                .send_request(
                    "tools/call",
                    json!({
                        "name": tool_name,
                        "arguments": if arguments.is_object() { arguments } else { json!({}) }
                    }),
                )
                .await
        };

        let elapsed = start.elapsed().as_millis() as u64;
        match result {
            Ok(val) => {
                let is_error = val
                    .get("isError")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                Ok(ToolExecutionResult {
                    server_name: server_name.to_string(),
                    tool_name: tool_name.to_string(),
                    success: !is_error,
                    duration_ms: elapsed,
                    output: val,
                    is_error,
                    raw_error: None,
                })
            }
            Err(err) => Ok(ToolExecutionResult {
                server_name: server_name.to_string(),
                tool_name: tool_name.to_string(),
                success: false,
                duration_ms: elapsed,
                output: json!({ "error": err }),
                is_error: true,
                raw_error: Some(err),
            }),
        }
    }

    pub async fn shutdown_all(&self) {
        let sessions: Vec<ConnectedServer> = {
            let mut map = self.connected.write().await;
            map.drain().map(|(_, v)| v).collect()
        };
        for server in sessions {
            server.session.shutdown().await;
        }
    }
}

async fn spawn_stdio_session(
    _server_name: &str,
    entry: &McpServerEntry,
) -> Result<ActiveSession, String> {
    let command_name = entry
        .command
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "stdio MCP server requires a non-empty 'command'".to_string())?;

    // Direct execution without invoking a shell interpreter
    let mut cmd = Command::new(command_name);
    cmd.args(&entry.args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    for (k, v) in &entry.env {
        cmd.env(k, v);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn '{command_name}': {e}"))?;

    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| "Failed to acquire child stdin pipe".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Failed to acquire child stdout pipe".to_string())?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| "Failed to acquire child stderr pipe".to_string())?;

    let pending: PendingMap = Arc::new(Mutex::new(HashMap::new()));
    let stderr_logs: Arc<RwLock<Vec<String>>> = Arc::new(RwLock::new(Vec::new()));

    // Spawn stdout JSON-RPC line reader task
    let pending_reader = Arc::clone(&pending);
    tokio::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Ok(msg) = serde_json::from_str::<Value>(trimmed) {
                if let Some(id) = msg.get("id").and_then(|v| v.as_u64()) {
                    let sender = { pending_reader.lock().await.remove(&id) };
                    if let Some(tx) = sender {
                        if let Some(err) = msg.get("error") {
                            let _ = tx.send(Err(format!("MCP RPC error: {err}")));
                        } else {
                            let res = msg.get("result").cloned().unwrap_or(Value::Null);
                            let _ = tx.send(Ok(res));
                        }
                    }
                }
            }
        }
        // Fail any inflight requests when stdout closes
        let mut guard = pending_reader.lock().await;
        for (_, tx) in guard.drain() {
            let _ = tx.send(Err("MCP stdout stream terminated".to_string()));
        }
    });

    // Spawn stderr diagnostic capture task
    let stderr_writer = Arc::clone(&stderr_logs);
    tokio::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let mut logs = stderr_writer.write().await;
            if logs.len() >= STDERR_RING_LIMIT {
                logs.remove(0);
            }
            logs.push(line);
        }
    });

    Ok(ActiveSession::Stdio(Arc::new(StdioSession {
        child: Arc::new(Mutex::new(child)),
        stdin: Arc::new(Mutex::new(stdin)),
        pending,
        next_id: AtomicU64::new(1),
        stderr_logs,
    })))
}

async fn create_http_session(entry: &McpServerEntry) -> Result<ActiveSession, String> {
    let url = entry
        .url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Remote HTTP/SSE MCP server requires a valid 'url'".to_string())?;

    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("Remote MCP URL must start with http:// or https://".to_string());
    }

    let mut header_map = HeaderMap::new();
    for (k, v) in &entry.headers {
        let name = HeaderName::from_bytes(k.as_bytes())
            .map_err(|e| format!("Invalid header name '{k}': {e}"))?;
        let val = HeaderValue::from_str(v)
            .map_err(|e| format!("Invalid header value for '{k}': {e}"))?;
        header_map.insert(name, val);
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(RPC_TIMEOUT_SECS + 5))
        .build()
        .map_err(|e| format!("Failed creating HTTP client: {e}"))?;

    Ok(ActiveSession::Http(Arc::new(HttpSession {
        client,
        endpoint_url: url.to_string(),
        headers: header_map,
        next_id: AtomicU64::new(1),
        session_id: Arc::new(RwLock::new(None)),
    })))
}

fn extract_tools(server_name: &str, result: &Value) -> Vec<McpToolDefinition> {
    let arr = match result.get("tools").and_then(|v| v.as_array()) {
        Some(a) => a,
        None => return Vec::new(),
    };

    arr.iter()
        .filter_map(|t| {
            let name = t.get("name")?.as_str()?.to_string();
            let description = t
                .get("description")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let input_schema = t
                .get("inputSchema")
                .or_else(|| t.get("parameters"))
                .cloned()
                .unwrap_or_else(|| json!({ "type": "object", "properties": {} }));
            Some(McpToolDefinition {
                server_name: server_name.to_string(),
                name,
                description,
                input_schema,
            })
        })
        .collect()
}

fn build_status(
    name: &str,
    entry: &McpServerEntry,
    conn: Option<&ConnectedServer>,
    error: Option<String>,
) -> McpServerStatus {
    let transport = entry.resolved_transport().to_string();
    let command_preview = if transport == "stdio" {
        let cmd = entry.command.clone().unwrap_or_default();
        if entry.args.is_empty() {
            cmd
        } else {
            format!("{} {}", cmd, entry.args.join(" "))
        }
    } else {
        entry.url.clone().unwrap_or_default()
    };

    let (status, tool_count, protocol_version, last_connected_at) = if let Some(c) = conn {
        (
            "connected".to_string(),
            c.tools.len(),
            c.protocol_version.clone(),
            Some(c.connected_at.clone()),
        )
    } else if error.is_some() {
        ("error".to_string(), 0, None, None)
    } else {
        ("disconnected".to_string(), 0, None, None)
    };

    McpServerStatus {
        name: name.to_string(),
        transport,
        status,
        tool_count,
        error,
        protocol_version,
        last_connected_at,
        command_preview,
        stderr_tail: Vec::new(),
    }
}

fn validate_server_name(name: &str) -> Result<(), String> {
    if name.is_empty() || name.len() > 64 {
        return Err("Server name must be between 1 and 64 characters".to_string());
    }
    if !name
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
    {
        return Err(
            "Server name may only contain alphanumeric characters, '-', '_', and '.'".to_string(),
        );
    }
    Ok(())
}

fn validate_server_entry(entry: &McpServerEntry) -> Result<(), String> {
    let transport = entry.resolved_transport();
    if transport == "stdio" {
        let cmd = entry.command.as_deref().unwrap_or("").trim();
        if cmd.is_empty() {
            return Err("stdio MCP server requires a 'command' field".to_string());
        }
    } else {
        let url = entry.url.as_deref().unwrap_or("").trim();
        if !url.starts_with("http://") && !url.starts_with("https://") {
            return Err("Remote MCP server requires a valid http:// or https:// 'url'".to_string());
        }
    }
    Ok(())
}
