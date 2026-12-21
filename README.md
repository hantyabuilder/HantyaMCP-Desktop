# HantyaMCP Desktop

Aplikasi desktop lintas platform (**Windows, Linux, macOS**) berbasis **Tauri v2 (Rust backend + React TypeScript + Tailwind CSS)** yang berfungsi sebagai **MCP Client & Multi-Agent AI Host** lokal yang ringan dan open-source.

*A lightweight, open-source, cross-platform desktop **MCP Client & Multi-Agent AI Host** built with **Tauri v2 (Rust + React TypeScript + Tailwind CSS)**.*

---

## Struktur Proyek / Project Structure

```text
hantyamcp-desktop/
├── mcp-servers/
│   └── hantya-toolkit-mcp.mjs      # MCP Server stdio asli (JSON-RPC 2.0) bawaan proyek
├── src-tauri/
│   ├── Cargo.toml                  # Dependensi Rust (Tauri v2, Tokio, Reqwest, Serde)
│   ├── build.rs                    # Build script Tauri v2
│   ├── tauri.conf.json             # Konfigurasi bundle desktop Win/macOS/Linux
│   ├── capabilities/default.json   # Permission window Tauri v2
│   ├── icons/README.md             # Panduan generate icon sebelum release build
│   └── src/
│       ├── main.rs                 # Entrypoint binary desktop
│       ├── lib.rs                  # Registrasi Tauri commands & cleanup shutdown
│       └── mcp_manager.rs          # Manajer siklus hidup MCP stdio & HTTP/SSE
├── src/
│   ├── components/
│   │   ├── LeftSidebar.tsx         # Manajer MCP Server & pemilih Persona Multi-Agent
│   │   ├── ChatPanel.tsx           # Agentic Chatbox + kartu lipat tool call + @Server
│   │   ├── RightInspector.tsx      # Tools Inspector (Test Run) & Pengaturan LLM
│   │   ├── AddServerModal.tsx      # Modal tambah server (Form & Editor JSON mentah)
│   │   ├── ToolCallCard.tsx        # Kartu lipat pemanggilan & hasil tool MCP
│   │   └── MarkdownContent.tsx     # Renderer Markdown aman (React JSX)
│   ├── data/presets.ts             # Definisi persona agen, preset ERPNext/Ads, model LLM
│   ├── lib/mcpClient.ts            # Adapter dual-runtime (Tauri IPC / Express API)
│   ├── types/mcp.ts                # Tipe TypeScript bersama
│   ├── App.tsx                     # Shell tata letak 3 kolom (Dark Mode)
│   └── index.css                   # Tailwind CSS v4 & tema Obsidian
├── server.ts                       # Bridge Express + Vite (untuk mode Web Preview)
├── mcp_config.example.json         # Contoh konfigurasi mcpServers siap salin
└── package.json
```

---

## Bahasa Indonesia

### 1. Fitur Utama
- **Manajemen MCP Server Lintas Transport (`src-tauri/src/mcp_manager.rs`)**:
  - Mendukung subprocess lokal berbasis `stdio` (`uv`, `uvx`, `python`, `python3`, `npx`, `node`) tanpa shell wrapper (`shell: false`).
  - Mendukung server MCP jarak jauh berbasis **HTTP / Streamable HTTP / SSE**.
  - Kompatibel 100% dengan format konfigurasi **Claude Desktop & Cline** pada file `~/.hantyadesktop/mcp_config.json`.
  - Perintah Tauri yang diekspos ke frontend: `load_mcp_config`, `save_mcp_config`, `connect_mcp_server`, `disconnect_mcp_server`, `restart_mcp_server`, `get_mcp_server_statuses`, `list_available_tools`, `execute_mcp_tool`, `get_mcp_config_path`, `load_app_settings`, dan `save_app_settings`.
- **Antarmuka 3 Kolom Modern (Dark Mode)**:
  - **Sidebar Kiri**: Daftar MCP server dengan status koneksi real-time (Hijau: Terhubung & jumlah tools, Merah: Error), switch On/Off, tombol Restart/Hapus, modal "+ Tambah MCP Server" (Form maupun Editor JSON mentah), serta pemilih Persona (*General Assistant*, *ERP & Akuntansi*, *Ads & Marketing Auditor*, *System & Code Engineer*).
  - **Panel Tengah (Chatbox Agentic)**: Percakapan multi-giliran dengan **Agentic Tool-Calling Loop**, kartu lipat (*collapsible card*) argumen JSON dan respons MCP server, serta autocomplete **`@NamaServer`** untuk memprioritaskan server tertentu.
  - **Panel Kanan (Inspector & Pengaturan LLM)**:
    - *Tools Inspector*: skema parameter JSON & tombol **"Test Run Tool"** manual.
    - *Pengaturan LLM*: **Google Gemini API** (`gemini-2.5-flash`, `gemini-2.5-pro`, `gemini-helium`) dan **Local OpenAI-Compatible Server** (`http://localhost:8080/v1` untuk `llama-server`, Ollama, LM Studio) lengkap dengan uji koneksi endpoint.

### 2. Prasyarat Build Desktop
1. **Node.js** `>= 20` & `npm`
2. **Rust & Cargo** (`>= 1.77.2`) via [rustup.rs](https://rustup.rs)
3. Dependensi OS Tauri v2:
   - **Windows**: Microsoft C++ Build Tools & WebView2
   - **macOS**: Xcode Command Line Tools (`xcode-select --install`)
   - **Linux (Ubuntu/Debian)**:
     ```bash
     sudo apt update
     sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
     ```

### 3. Menjalankan & Kompilasi Desktop (`npm run tauri:build`)
```bash
# 1. Install dependensi frontend & CLI
npm install

# 2. (Opsional) Generate icon platform dari logo 1024x1024 PNG
npx @tauri-apps/cli@2 icon path/to/logo-1024.png

# 3. Jalankan mode pengembangan (Tauri + Vite + Express bridge)
npm run tauri:dev

# 4. Kompilasi installer lintas platform (.msi/.exe, .dmg/.app, .AppImage/.deb)
npm run tauri:build
```

Untuk menjalankan **mode Web Preview** saja (tanpa Rust):
```bash
export GEMINI_API_KEY="your_api_key"
npm run dev
# Buka http://localhost:3000
```

### 4. Contoh Menghubungkan MCP Server ERPNext & Google Ads
Salin file `mcp_config.example.json` ke `~/.hantyadesktop/mcp_config.json` (Windows: `%USERPROFILE%\.hantyadesktop\mcp_config.json`):

```json
{
  "mcpServers": {
    "erpnext-mcp": {
      "command": "uvx",
      "args": ["frappe-mcp-server"],
      "env": {
        "ERPNEXT_URL": "https://erp.perusahaan.co.id",
        "ERPNEXT_API_KEY": "ISI_API_KEY",
        "ERPNEXT_API_SECRET": "ISI_API_SECRET"
      }
    },
    "google-ads-mcp": {
      "command": "uv",
      "args": ["run", "--directory", "/path/ke/google-ads-mcp", "server.py"],
      "env": {
        "GOOGLE_ADS_DEVELOPER_TOKEN": "ISI_DEV_TOKEN",
        "GOOGLE_ADS_CUSTOMER_ID": "1234567890",
        "GOOGLE_APPLICATION_CREDENTIALS": "/path/ke/service-account.json"
      }
    }
  }
}
```

---

## English

### 1. Key Features
- **Full MCP Lifecycle Manager (`src-tauri/src/mcp_manager.rs`)**:
  - Spawns, restarts, and cleanly terminates local `stdio` MCP servers (`uv`, `uvx`, `python`, `python3`, `npx`, `node`) directly without invoking a shell interpreter.
  - Connects to remote **HTTP / Streamable HTTP / SSE** MCP gateways with custom headers and session tracking.
  - Reads and writes `~/.hantyadesktop/mcp_config.json` using the exact `mcpServers` schema compatible with **Claude Desktop & Cline**.
  - Exposes typed Tauri v2 commands: `load_mcp_config`, `save_mcp_config`, `connect_mcp_server`, `disconnect_mcp_server`, `restart_mcp_server`, `get_mcp_server_statuses`, `list_available_tools`, `execute_mcp_tool`, `get_mcp_config_path`, `load_app_settings`, and `save_app_settings`.
- **Included Real `stdio` MCP Server**:
  - `mcp-servers/hantya-toolkit-mcp.mjs` implements JSON-RPC 2.0 (`initialize`, `notifications/initialized`, `tools/list`, `tools/call`) with 5 working tools: `get_host_runtime_info`, `calculate_erp_margin`, `audit_ads_metrics`, `validate_mcp_config_json`, and `inspect_json_schema`.
- **3-Column Dark Mode Workstation**:
  - **Left Sidebar**: MCP Server manager with live status indicator, On/Off toggle, Restart/Delete actions, Form/JSON modal, and Multi-Agent Persona selector.
  - **Center Chatbox**: Multi-turn conversation with an **Agentic Tool-Calling Loop**, collapsible tool execution cards (arguments + raw MCP response + duration), and **`@ServerName`** mention autocomplete to prioritize specific MCP servers.
  - **Right Panel**: **Tools Inspector** (parameter schemas + manual Test Run Tool) and **LLM Settings** (Google Gemini API & Local OpenAI-Compatible servers such as `llama-server`, Ollama, and LM Studio).

### 2. Prerequisites & Build Instructions
1. Install **Node.js >= 20** and **Rust >= 1.77.2** ([rustup.rs](https://rustup.rs)).
2. Install OS-specific Tauri v2 build libraries (WebView2 on Windows, Xcode CLI on macOS, `libwebkit2gtk-4.1-dev` on Linux).
3. Build and run:
   ```bash
   npm install
   npx @tauri-apps/cli@2 icon path/to/logo-1024.png   # required before bundling
   npm run tauri:dev                                  # desktop development
   npm run tauri:build                                # production installer
   ```

### 3. Web Preview & Local Development
```bash
GEMINI_API_KEY="your_gemini_key" npm run dev
```
The Express + Vite bridge serves the UI on `http://localhost:3000`, persists MCP configs to `~/.hantyadesktop/mcp_config.json`, manages live `stdio` / HTTP MCP connections, and runs server-side agentic tool-calling loops via the `@google/genai` Interactions API or your local OpenAI-compatible endpoint.
