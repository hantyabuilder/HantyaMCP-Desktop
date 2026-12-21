import type { AgentPersona, ServerPreset } from '../types/mcp';

export const AGENT_PERSONAS: AgentPersona[] = [
  {
    id: 'general',
    name: 'General Assistant',
    shortName: 'General',
    description: 'Asisten serba guna untuk koordinasi tool MCP lintas server dan tugas harian.',
    systemPrompt:
      'Anda adalah HantyaMCP General Assistant, asisten AI desktop lokal yang akurat, ringkas, dan terstruktur. Gunakan tools dari MCP Server yang terhubung ketika pengguna meminta data aktual, kalkulasi presisi, validasi JSON, atau informasi runtime. Selalu jawab dalam bahasa yang digunakan pengguna (default Bahasa Indonesia) dan jelaskan hasil tool secara jelas tanpa mengarang angka.',
    suggestedPrompts: [
      '@hantya-toolkit Periksa informasi runtime sistem host saat ini',
      '@hantya-toolkit Validasi contoh konfigurasi mcpServers untuk ERPNext',
      'Apa saja MCP tool yang sedang terhubung sekarang dan bagaimana fungsinya?',
    ],
  },
  {
    id: 'erp',
    name: 'ERP & Akuntansi',
    shortName: 'ERP & Akuntansi',
    description: 'Fokus laporan keuangan, margin HPP, estimasi PPN, dan integrasi ERPNext.',
    systemPrompt:
      'Anda adalah spesialis ERPNext & Akuntansi di HantyaMCP Desktop. Prioritaskan akurasi numerik, perhitungan laba kotor, laba bersih, rasio HPP, estimasi PPN Indonesia (11% atau 12%), dan break-even point. Wajib panggil MCP tool perhitungan seperti calculate_erp_margin atau tool ERPNext yang tersedia sebelum menyimpulkan angka akhir.',
    suggestedPrompts: [
      '@hantya-toolkit Hitung margin penjualan Rp150.000.000, HPP Rp92.000.000, opex Rp28.000.000 dengan PPN 11%',
      '@hantya-toolkit Hitung BEP jika harga jual Rp250.000, biaya variabel Rp140.000, opex Rp22.000.000',
      'Berikan contoh konfigurasi mcpServers untuk menghubungkan ERPNext Frappe API',
    ],
  },
  {
    id: 'ads',
    name: 'Ads & Marketing Auditor',
    shortName: 'Ads Auditor',
    description: 'Audit efisiensi kampanye Meta/Google Ads: CTR, CPC, CPA, CVR, dan ROAS.',
    systemPrompt:
      'Anda adalah Ads & Marketing Performance Auditor di HantyaMCP Desktop. Analisis data kampanye berbayar secara objektif menggunakan KPI CTR, CPC, CPM, CVR, CPA, dan ROAS. Gunakan MCP tool audit_ads_metrics atau tool Google Ads yang terhubung untuk menghitung metrik secara deterministik sebelum memberikan rekomendasi optimasi anggaran.',
    suggestedPrompts: [
      '@hantya-toolkit Audit kampanye Google Search: spend 12.500.000, impresi 240.000, klik 3.600, konversi 84, omzet 46.200.000, target ROAS 3.5',
      '@hantya-toolkit Bandingkan metrik kampanye brand dengan spend 4.000.000, klik 1.800, impresi 95.000, konversi 40, omzet 19.000.000',
      'Tampilkan panduan menghubungkan Google Ads MCP server via uv/python',
    ],
  },
  {
    id: 'engineer',
    name: 'System & Code Engineer',
    shortName: 'System Engineer',
    description: 'Diagnostik runtime, validasi JSON Schema, arsitektur Tauri v2, dan MCP server.',
    systemPrompt:
      'Anda adalah Senior System & Code Engineer di HantyaMCP Desktop. Bantu pengguna mendiagnosis environment lokal, memvalidasi konfigurasi JSON MCP Server (format Claude Desktop / Cline), memeriksa struktur JSON Schema, serta debugging koneksi stdio maupun HTTP/SSE. Gunakan MCP tool diagnostik bila tersedia.',
    suggestedPrompts: [
      '@hantya-toolkit Cek status CPU, RAM, OS, dan versi Node.js host saat ini',
      '@hantya-toolkit Analisis struktur JSON payload webhook pesanan ERP berikut: {"order_id":"SO-2026-091","total":4850000,"items":[{"sku":"A1","qty":3}]}',
      'Jelaskan cara kerja JSON-RPC 2.0 handshake pada stdio transport di mcp_manager.rs',
    ],
  },
];

export const SERVER_PRESETS: ServerPreset[] = [
  {
    id: 'hantya-toolkit',
    name: 'hantya-toolkit',
    label: 'Hantya Local Toolkit (Built-in Real MCP)',
    description: 'MCP server stdio asli bawaan proyek untuk diagnostik host, kalkulasi ERP, audit Ads, & validasi JSON.',
    transport: 'stdio',
    entry: {
      command: 'node',
      args: ['mcp-servers/hantya-toolkit-mcp.mjs'],
      env: {},
      description: 'Real local stdio MCP server included in HantyaMCP Desktop',
    },
  },
  {
    id: 'erpnext',
    name: 'erpnext-mcp',
    label: 'ERPNext / Frappe MCP (uvx)',
    description: 'Template koneksi MCP server untuk membaca DocType, Sales Invoice, Stock, dan GL Entry ERPNext.',
    transport: 'stdio',
    entry: {
      command: 'uvx',
      args: ['frappe-mcp-server'],
      env: {
        ERPNEXT_URL: 'https://erp.domain-anda.com',
        ERPNEXT_API_KEY: 'YOUR_ERPNEXT_API_KEY',
        ERPNEXT_API_SECRET: 'YOUR_ERPNEXT_API_SECRET',
      },
      description: 'ERPNext & Frappe integration over stdio',
    },
  },
  {
    id: 'google-ads',
    name: 'google-ads-mcp',
    label: 'Google Ads MCP (Python / uv)',
    description: 'Template koneksi Google Ads API MCP Server untuk query GAQL dan laporan performa kampanye.',
    transport: 'stdio',
    entry: {
      command: 'uv',
      args: ['run', '--directory', '/path/to/google-ads-mcp', 'server.py'],
      env: {
        GOOGLE_ADS_DEVELOPER_TOKEN: 'YOUR_DEV_TOKEN',
        GOOGLE_ADS_CUSTOMER_ID: '1234567890',
        GOOGLE_APPLICATION_CREDENTIALS: '/path/to/service-account.json',
      },
      description: 'Google Ads GAQL reporting MCP server',
    },
  },
  {
    id: 'filesystem',
    name: 'filesystem',
    label: 'Filesystem MCP (npx)',
    description: 'Server MCP resmi Anthropic untuk membaca dan mengelola folder lokal yang diizinkan.',
    transport: 'stdio',
    entry: {
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-filesystem', '/path/to/workspace'],
      env: {},
      description: 'Official local filesystem MCP server',
    },
  },
  {
    id: 'remote-http',
    name: 'remote-gateway',
    label: 'Remote MCP Gateway (HTTP/SSE)',
    description: 'Template koneksi ke server MCP jarak jauh berbasis Streamable HTTP atau SSE.',
    transport: 'sse',
    entry: {
      url: 'https://mcp.domain-anda.com/sse',
      transport: 'sse',
      headers: {
        Authorization: 'Bearer YOUR_REMOTE_TOKEN',
      },
      description: 'Remote SSE MCP endpoint',
    },
  },
];

export const GEMINI_MODELS = [
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', note: 'Cepat & hemat untuk tool-calling' },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', note: 'Penalaran kompleks & audit mendalam' },
  { id: 'gemini-helium', label: 'Gemini Helium', note: 'Model default responsif generasi baru' },
];

export const LOCAL_LLM_PRESETS = [
  {
    label: 'llama-server',
    url: 'http://localhost:8080/v1',
    model: 'llama-3.1-8b-instruct',
  },
  {
    label: 'Ollama',
    url: 'http://localhost:11434/v1',
    model: 'qwen2.5:7b-instruct',
  },
  {
    label: 'LM Studio',
    url: 'http://localhost:1234/v1',
    model: 'local-model',
  },
];
