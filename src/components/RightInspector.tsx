import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FolderCog,
  Loader2,
  Play,
  Search,
  Wrench,
  AlertCircle,
  Cpu,
  KeyRound,
} from 'lucide-react';
import { GEMINI_MODELS, LOCAL_LLM_PRESETS } from '../data/presets';
import { executeMcpTool, testLocalLlmEndpoint } from '../lib/mcpClient';
import type {
  AppSettings,
  LlmEnvStatus,
  McpToolDefinition,
  ToolExecutionResult,
} from '../types/mcp';

interface RightInspectorProps {
  tools: McpToolDefinition[];
  settings: AppSettings;
  envStatus: LlmEnvStatus | null;
  onUpdateSettings: (next: AppSettings) => void;
  onOpenJsonEditor: () => void;
}

function buildDefaultArgs(tool: McpToolDefinition): Record<string, unknown> {
  const props = tool.inputSchema?.properties ?? {};
  const sample: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(props)) {
    if (schema.default !== undefined) {
      sample[key] = schema.default;
    } else if (schema.type === 'number' || schema.type === 'integer') {
      sample[key] = 0;
    } else if (schema.type === 'boolean') {
      sample[key] = false;
    } else if (schema.type === 'array') {
      sample[key] = [];
    } else if (schema.type === 'object') {
      sample[key] = {};
    } else {
      sample[key] = '';
    }
  }
  return sample;
}

export function RightInspector({
  tools,
  settings,
  envStatus,
  onUpdateSettings,
  onOpenJsonEditor,
}: RightInspectorProps) {
  const [activeTab, setActiveTab] = useState<'tools' | 'llm'>('tools');
  const [search, setSearch] = useState('');
  const [selectedToolKey, setSelectedToolKey] = useState<string | null>(null);
  const [argsDraft, setArgsDraft] = useState('{}');
  const [runningTool, setRunningTool] = useState(false);
  const [toolResult, setToolResult] = useState<ToolExecutionResult | null>(null);
  const [jsonError, setJsonError] = useState<string | null>(null);

  const [testingLocal, setTestingLocal] = useState(false);
  const [localTestStatus, setLocalTestStatus] = useState<{
    ok: boolean;
    models: string[];
    latencyMs: number;
    error?: string;
  } | null>(null);

  const filteredTools = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tools;
    return tools.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.serverName.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q)
    );
  }, [tools, search]);

  const handleToggleTool = (tool: McpToolDefinition) => {
    const key = `${tool.serverName}::${tool.name}`;
    if (selectedToolKey === key) {
      setSelectedToolKey(null);
      return;
    }
    setSelectedToolKey(key);
    setArgsDraft(JSON.stringify(buildDefaultArgs(tool), null, 2));
    setToolResult(null);
    setJsonError(null);
  };

  const handleRunManualTool = async (tool: McpToolDefinition) => {
    let parsed: Record<string, unknown>;
    try {
      const val = argsDraft.trim() ? JSON.parse(argsDraft) : {};
      if (!val || typeof val !== 'object' || Array.isArray(val)) {
        setJsonError('Argumen harus berupa objek JSON.');
        return;
      }
      parsed = val as Record<string, unknown>;
      setJsonError(null);
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : 'JSON tidak valid');
      return;
    }

    setRunningTool(true);
    setToolResult(null);
    try {
      const res = await executeMcpTool(tool.serverName, tool.name, parsed);
      setToolResult(res);
    } catch (err) {
      setToolResult({
        serverName: tool.serverName,
        toolName: tool.name,
        success: false,
        durationMs: 0,
        output: { error: err instanceof Error ? err.message : String(err) },
        isError: true,
        rawError: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setRunningTool(false);
    }
  };

  const handleTestLocal = async () => {
    setTestingLocal(true);
    setLocalTestStatus(null);
    try {
      const res = await testLocalLlmEndpoint(settings.localBaseUrl, settings.localApiKey);
      setLocalTestStatus(res);
    } catch (err) {
      setLocalTestStatus({
        ok: false,
        models: [],
        latencyMs: 0,
        error: err instanceof Error ? err.message : 'Gagal menghubungi endpoint',
      });
    } finally {
      setTestingLocal(false);
    }
  };

  return (
    <aside className="flex flex-col h-full bg-[#10141D] border-l border-[#232A38] overflow-hidden">
      {/* Segmented Tab Control */}
      <div className="p-3 border-b border-[#1D2432] shrink-0">
        <div className="grid grid-cols-2 gap-1 p-1 bg-[#0B0E14] rounded-lg border border-[#1E2534]">
          <button
            type="button"
            onClick={() => setActiveTab('tools')}
            className={`px-2.5 py-1.5 text-[12px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'tools'
                ? 'bg-[#1A2233] text-[#F1F5F9]'
                : 'text-[#7D89A1] hover:text-[#CBD5E1]'
            }`}
          >
            Tools Inspector
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('llm')}
            className={`px-2.5 py-1.5 text-[12px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'llm'
                ? 'bg-[#1A2233] text-[#F1F5F9]'
                : 'text-[#7D89A1] hover:text-[#CBD5E1]'
            }`}
          >
            Pengaturan LLM
          </button>
        </div>
      </div>

      {activeTab === 'tools' ? (
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="px-4 py-3 border-b border-[#1A202E] shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#68738A] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari tool atau server..."
                className="w-full pl-8 pr-3 py-1.5 text-[12.5px] bg-[#0B0E14] border border-[#232A38] focus:border-[#3B82F6] rounded-md text-[#E6EAF2] placeholder-[#5C677D] focus:outline-none"
              />
            </div>
            <div className="mt-2 text-[11px] text-[#68738A] tabular-nums">
              {filteredTools.length} dari {tools.length} tool aktif
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#1A202E]">
            {filteredTools.length === 0 ? (
              <div className="px-4 py-10 text-center">
                <Wrench className="w-6 h-6 text-[#4B5568] mx-auto mb-2" />
                <p className="text-[13px] font-medium text-[#CBD5E1] mb-1">
                  {tools.length === 0 ? 'Belum ada tool aktif' : 'Tool tidak ditemukan'}
                </p>
                <p className="text-[12px] text-[#68738A]">
                  {tools.length === 0
                    ? 'Aktifkan minimal satu MCP Server di sidebar kiri untuk memeriksa tools.'
                    : 'Coba kata kunci pencarian lain.'}
                </p>
              </div>
            ) : (
              filteredTools.map((tool) => {
                const key = `${tool.serverName}::${tool.name}`;
                const expanded = selectedToolKey === key;
                const properties = tool.inputSchema?.properties ?? {};
                const requiredSet = new Set(tool.inputSchema?.required ?? []);

                return (
                  <div key={key} className="bg-[#10141D]">
                    <button
                      type="button"
                      onClick={() => handleToggleTool(tool)}
                      className="w-full px-4 py-3 text-left hover:bg-[#141A26] transition-colors cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="font-mono text-[12.5px] font-medium text-[#E6EAF2] truncate">
                            {tool.name}
                          </div>
                          <div className="font-mono text-[11px] text-[#60A5FA] mt-0.5 truncate">
                            {tool.serverName}
                          </div>
                        </div>
                        {expanded ? (
                          <ChevronDown className="w-4 h-4 text-[#68738A] shrink-0 mt-0.5" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-[#68738A] shrink-0 mt-0.5" />
                        )}
                      </div>
                      {tool.description && (
                        <p className="mt-1.5 text-[12px] text-[#8B97AD] line-clamp-2 leading-snug">
                          {tool.description}
                        </p>
                      )}
                    </button>

                    {expanded && (
                      <div className="px-4 pb-4 pt-2 border-t border-[#1A202E] bg-[#0D1119] space-y-3">
                        {/* Schema parameters */}
                        <div>
                          <div className="text-[11.5px] font-medium text-[#94A0B8] mb-1.5">
                            Skema Parameter
                          </div>
                          {Object.keys(properties).length === 0 ? (
                            <p className="text-[11.5px] text-[#68738A]">Tidak ada parameter wajib.</p>
                          ) : (
                            <div className="space-y-1.5">
                              {Object.entries(properties).map(([propName, meta]) => (
                                <div key={propName} className="text-[11.5px] leading-snug">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono text-[#E6EAF2]">{propName}</span>
                                    <span className="font-mono text-[#68738A]">
                                      {meta.type ?? 'any'}
                                    </span>
                                    {requiredSet.has(propName) && (
                                      <span className="text-[#F87171]">wajib</span>
                                    )}
                                  </div>
                                  {meta.description && (
                                    <p className="text-[#7D89A1] mt-0.5">{meta.description}</p>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Manual Test Run Tool */}
                        <div>
                          <label className="block text-[11.5px] font-medium text-[#94A0B8] mb-1">
                            Argumen JSON (Test Run)
                          </label>
                          <textarea
                            rows={5}
                            value={argsDraft}
                            onChange={(e) => setArgsDraft(e.target.value)}
                            spellCheck={false}
                            className="w-full p-2.5 font-mono text-[11.5px] bg-[#090C11] border border-[#232A38] focus:border-[#3B82F6] rounded-md text-[#D8E0EE] focus:outline-none"
                          />
                          {jsonError && (
                            <p className="mt-1 text-[11px] text-[#F87171]">{jsonError}</p>
                          )}

                          <button
                            type="button"
                            disabled={runningTool}
                            onClick={() => handleRunManualTool(tool)}
                            className="mt-2 w-full flex items-center justify-center gap-1.5 px-3 py-2 text-[12px] font-medium text-white bg-[#2563EB] hover:bg-[#3B82F6] disabled:opacity-50 rounded-md transition-colors cursor-pointer"
                          >
                            {runningTool ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Play className="w-3.5 h-3.5" />
                            )}
                            <span>{runningTool ? 'Menjalankan...' : 'Test Run Tool'}</span>
                          </button>
                        </div>

                        {toolResult && (
                          <div>
                            <div className="flex items-center justify-between text-[11px] mb-1">
                              <span
                                className={`inline-flex items-center gap-1 ${
                                  toolResult.isError ? 'text-[#F87171]' : 'text-[#4ADE80]'
                                }`}
                              >
                                {toolResult.isError ? (
                                  <AlertCircle className="w-3 h-3" />
                                ) : (
                                  <CheckCircle2 className="w-3 h-3" />
                                )}
                                {toolResult.isError ? 'Error' : 'Respons Berhasil'}
                              </span>
                              <span className="font-mono tabular-nums text-[#68738A]">
                                {toolResult.durationMs} ms
                              </span>
                            </div>
                            <pre className="p-2.5 rounded-md bg-[#090C11] border border-[#232A38] font-mono text-[11px] text-[#C7D2E5] overflow-x-auto max-h-48">
                              <code>{JSON.stringify(toolResult.output, null, 2)}</code>
                            </pre>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
          {/* Provider Switcher */}
          <div>
            <label className="block text-[12px] font-medium text-[#CBD5E1] mb-2">
              Provider Model AI
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => onUpdateSettings({ ...settings, provider: 'gemini' })}
                className={`px-3 py-2 text-[12px] font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                  settings.provider === 'gemini'
                    ? 'bg-[#1A2438] border-[#3B82F6] text-[#F1F5F9]'
                    : 'bg-[#141925] border-[#232A38] text-[#94A0B8] hover:text-[#E6EAF2]'
                }`}
              >
                Google Gemini
              </button>
              <button
                type="button"
                onClick={() => onUpdateSettings({ ...settings, provider: 'local' })}
                className={`px-3 py-2 text-[12px] font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                  settings.provider === 'local'
                    ? 'bg-[#1A2438] border-[#3B82F6] text-[#F1F5F9]'
                    : 'bg-[#141925] border-[#232A38] text-[#94A0B8] hover:text-[#E6EAF2]'
                }`}
              >
                Local OpenAI
              </button>
            </div>
          </div>

          {settings.provider === 'gemini' ? (
            <div className="space-y-4">
              <div>
                <label className="block text-[12px] font-medium text-[#CBD5E1] mb-1.5">
                  Pilihan Model Gemini
                </label>
                <div className="space-y-1.5">
                  {GEMINI_MODELS.map((m) => {
                    const selected = settings.geminiModel === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => onUpdateSettings({ ...settings, geminiModel: m.id })}
                        className={`w-full text-left px-3 py-2 rounded-md border transition-colors cursor-pointer ${
                          selected
                            ? 'bg-[#172235] border-[#3B82F6] text-[#F1F5F9]'
                            : 'bg-[#131823] border-[#232A38] text-[#94A0B8] hover:text-[#E6EAF2]'
                        }`}
                      >
                        <div className="text-[12.5px] font-medium">{m.label}</div>
                        <div className="text-[11px] text-[#7D89A1] mt-0.5">{m.note}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="p-3 rounded-md border border-[#232A38] bg-[#0D1119] space-y-1.5">
                <div className="flex items-center gap-2 text-[12px] font-medium text-[#CBD5E1]">
                  <KeyRound className="w-3.5 h-3.5 text-[#60A5FA]" />
                  <span>GEMINI_API_KEY</span>
                </div>
                <p className="text-[11.5px] text-[#7D89A1] leading-relaxed">
                  {envStatus?.geminiConfiguredOnServer
                    ? 'Terdeteksi aktif di environment server backend (dikelola otomatis melalui Settings > Secrets).'
                    : 'Dikelola melalui environment server (Settings > Secrets) pada mode web, atau file lokal ~/.hantyadesktop/settings.json pada build Tauri desktop.'}
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#CBD5E1] mb-2">
                  <Cpu className="w-3.5 h-3.5 text-[#60A5FA]" />
                  <span>Preset Server Lokal</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {LOCAL_LLM_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          ...settings,
                          localBaseUrl: preset.url,
                          localModel: preset.model,
                        })
                      }
                      className="px-2.5 py-1 text-[11.5px] rounded border border-[#232A38] bg-[#141925] hover:bg-[#1C2434] text-[#CBD5E1] transition-colors cursor-pointer"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[12px] text-[#94A0B8] mb-1">Base URL OpenAI-Compatible</label>
                <input
                  type="url"
                  value={settings.localBaseUrl}
                  onChange={(e) => onUpdateSettings({ ...settings, localBaseUrl: e.target.value })}
                  placeholder="http://localhost:8080/v1"
                  className="w-full px-3 py-2 font-mono text-[12px] bg-[#0B0E14] border border-[#232A38] focus:border-[#3B82F6] rounded-md text-[#E6EAF2] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[12px] text-[#94A0B8] mb-1">Nama Model</label>
                <input
                  type="text"
                  value={settings.localModel}
                  onChange={(e) => onUpdateSettings({ ...settings, localModel: e.target.value })}
                  placeholder="llama-3.1-8b-instruct"
                  className="w-full px-3 py-2 font-mono text-[12px] bg-[#0B0E14] border border-[#232A38] focus:border-[#3B82F6] rounded-md text-[#E6EAF2] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[12px] text-[#94A0B8] mb-1">API Key / Bearer Token (Opsional)</label>
                <input
                  type="password"
                  value={settings.localApiKey}
                  onChange={(e) => onUpdateSettings({ ...settings, localApiKey: e.target.value })}
                  placeholder="Kosongkan untuk llama-server/Ollama lokal"
                  className="w-full px-3 py-2 font-mono text-[12px] bg-[#0B0E14] border border-[#232A38] focus:border-[#3B82F6] rounded-md text-[#E6EAF2] focus:outline-none"
                />
              </div>

              <button
                type="button"
                disabled={testingLocal}
                onClick={handleTestLocal}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-[12px] font-medium text-[#E6EAF2] bg-[#1A2233] hover:bg-[#232F46] border border-[#2B3954] rounded-md transition-colors cursor-pointer disabled:opacity-50"
              >
                {testingLocal && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Test Koneksi Endpoint</span>
              </button>

              {localTestStatus && (
                <div
                  className={`p-2.5 rounded-md border text-[11.5px] leading-snug ${
                    localTestStatus.ok
                      ? 'border-[#1F4E33] bg-[#0F1F17] text-[#86EFAC]'
                      : 'border-[#5B2121] bg-[#211316] text-[#FCA5A5]'
                  }`}
                >
                  {localTestStatus.ok ? (
                    <div>
                      <div className="font-medium">
                        Terhubung ({localTestStatus.latencyMs} ms)
                      </div>
                      {localTestStatus.models.length > 0 && (
                        <div className="mt-1 font-mono text-[11px] text-[#BBF7D0]">
                          Model: {localTestStatus.models.slice(0, 4).join(', ')}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div>Gagal terhubung: {localTestStatus.error}</div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Shared Agent Loop Settings */}
          <div className="pt-4 border-t border-[#1D2432]">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-[12px] text-[#94A0B8]">Maks. Iterasi Tool-Calling</label>
              <span className="font-mono text-[12px] tabular-nums text-[#E6EAF2]">
                {settings.maxToolSteps}
              </span>
            </div>
            <input
              type="range"
              min={1}
              max={12}
              value={settings.maxToolSteps}
              onChange={(e) =>
                onUpdateSettings({ ...settings, maxToolSteps: Number(e.target.value) })
              }
              className="w-full accent-[#3B82F6] cursor-pointer"
            />
          </div>

          {/* Config Path Reference */}
          <div className="pt-4 border-t border-[#1D2432] space-y-2">
            <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#CBD5E1]">
              <FolderCog className="w-3.5 h-3.5 text-[#68738A]" />
              <span>File Konfigurasi MCP</span>
            </div>
            <div className="p-2.5 rounded-md bg-[#0B0E14] border border-[#1E2534] font-mono text-[11px] text-[#8B97AD] break-all">
              {envStatus?.configPath || '~/.hantyadesktop/mcp_config.json'}
            </div>
            <button
              type="button"
              onClick={onOpenJsonEditor}
              className="text-[12px] font-medium text-[#60A5FA] hover:underline cursor-pointer"
            >
              Buka Editor JSON mcpServers
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}
