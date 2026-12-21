import { useEffect, useState } from 'react';
import { AlertCircle, Plus, Trash2, X } from 'lucide-react';
import { SERVER_PRESETS } from '../data/presets';
import type { McpConfig, McpServerEntry, McpTransport, ServerPreset } from '../types/mcp';

interface AddServerModalProps {
  open: boolean;
  initialTab: 'form' | 'json';
  currentConfig: McpConfig;
  onClose: () => void;
  onSaveConfig: (nextConfig: McpConfig, connectServerName?: string) => Promise<void>;
}

interface EnvRow {
  key: string;
  value: string;
}

export function AddServerModal({
  open,
  initialTab,
  currentConfig,
  onClose,
  onSaveConfig,
}: AddServerModalProps) {
  const [tab, setTab] = useState<'form' | 'json'>(initialTab);
  const [name, setName] = useState('');
  const [transport, setTransport] = useState<McpTransport>('stdio');
  const [command, setCommand] = useState('npx');
  const [argsText, setArgsText] = useState('');
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [envRows, setEnvRows] = useState<EnvRow[]>([]);
  const [rawJson, setRawJson] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setRawJson(JSON.stringify(currentConfig, null, 2));
    setError(null);
  }, [open, initialTab, currentConfig]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const applyPreset = (preset: ServerPreset) => {
    setName(preset.name);
    setTransport(preset.transport);
    setDescription(preset.entry.description ?? '');
    if (preset.transport === 'stdio') {
      setCommand(preset.entry.command ?? 'node');
      setArgsText((preset.entry.args ?? []).join(' '));
      setEnvRows(
        Object.entries(preset.entry.env ?? {}).map(([key, value]) => ({ key, value }))
      );
      setUrl('');
    } else {
      setUrl(preset.entry.url ?? '');
      setEnvRows(
        Object.entries(preset.entry.headers ?? {}).map(([key, value]) => ({ key, value }))
      );
      setCommand('');
      setArgsText('');
    }
    setError(null);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanName = name.trim();
    if (!/^[a-zA-Z0-9._-]{1,64}$/.test(cleanName)) {
      setError('Nama server wajib diisi (huruf, angka, "-", "_", atau ".").');
      return;
    }

    const kvMap: Record<string, string> = {};
    for (const row of envRows) {
      if (row.key.trim()) {
        kvMap[row.key.trim()] = row.value;
      }
    }

    let entry: McpServerEntry;
    if (transport === 'stdio') {
      if (!command.trim()) {
        setError('Field command wajib diisi untuk transport stdio.');
        return;
      }
      const parsedArgs = argsText
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      entry = {
        command: command.trim(),
        args: parsedArgs,
        ...(Object.keys(kvMap).length > 0 ? { env: kvMap } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
      };
    } else {
      if (!/^https?:\/\//i.test(url.trim())) {
        setError('URL remote MCP harus dimulai dengan http:// atau https://.');
        return;
      }
      entry = {
        url: url.trim(),
        transport,
        ...(Object.keys(kvMap).length > 0 ? { headers: kvMap } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
      };
    }

    const nextConfig: McpConfig = {
      mcpServers: {
        ...currentConfig.mcpServers,
        [cleanName]: entry,
      },
    };

    setSaving(true);
    try {
      await onSaveConfig(nextConfig, cleanName);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveJson = async () => {
    setError(null);
    let parsed: McpConfig;
    try {
      const val = JSON.parse(rawJson);
      if (!val || typeof val !== 'object' || !val.mcpServers || typeof val.mcpServers !== 'object') {
        setError('Format harus memiliki objek root "mcpServers".');
        return;
      }
      parsed = val as McpConfig;
    } catch (err) {
      setError(`JSON tidak valid: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }

    setSaving(true);
    try {
      await onSaveConfig(parsed);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="mcp-modal-title"
        className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-xl border border-[#2A3346] bg-[#10141D] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#1D2432] flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 id="mcp-modal-title" className="font-display text-[16px] font-semibold text-[#F1F5F9]">
              Konfigurasi MCP Server
            </h2>
            <p className="text-[12px] text-[#7D89A1] mt-0.5">
              100% kompatibel dengan format mcpServers Claude Desktop & Cline.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal"
            className="p-1.5 text-[#7D89A1] hover:text-[#E6EAF2] rounded-md hover:bg-[#1A2233] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="px-5 pt-3 shrink-0">
          <div className="inline-flex gap-1 p-1 bg-[#0B0E14] border border-[#1E2534] rounded-lg">
            <button
              type="button"
              onClick={() => setTab('form')}
              className={`px-3 py-1.5 text-[12px] font-medium rounded-md transition-colors cursor-pointer ${
                tab === 'form' ? 'bg-[#1A2233] text-[#F1F5F9]' : 'text-[#7D89A1] hover:text-[#CBD5E1]'
              }`}
            >
              Form Input
            </button>
            <button
              type="button"
              onClick={() => {
                setRawJson(JSON.stringify(currentConfig, null, 2));
                setTab('json');
              }}
              className={`px-3 py-1.5 text-[12px] font-medium rounded-md transition-colors cursor-pointer ${
                tab === 'json' ? 'bg-[#1A2233] text-[#F1F5F9]' : 'text-[#7D89A1] hover:text-[#CBD5E1]'
              }`}
            >
              Editor JSON (mcpServers)
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {error && (
            <div className="mb-4 p-3 rounded-md border border-[#5B2121] bg-[#211316] text-[12.5px] text-[#FCA5A5] flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#F87171]" />
              <span>{error}</span>
            </div>
          )}

          {tab === 'form' ? (
            <form id="add-mcp-form" onSubmit={handleSaveForm} className="space-y-4">
              {/* Presets */}
              <div>
                <div className="text-[12px] font-medium text-[#94A0B8] mb-2">
                  Template Cepat
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {SERVER_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset)}
                      className="px-2.5 py-1.5 text-[11.5px] rounded-md border border-[#232A38] bg-[#151B27] hover:border-[#3B82F6] text-[#CBD5E1] transition-colors cursor-pointer"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] text-[#94A0B8] mb-1">Nama Server</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="erpnext-mcp"
                    className="w-full px-3 py-2 font-mono text-[12.5px] bg-[#0B0E14] border border-[#232A38] focus:border-[#3B82F6] rounded-md text-[#E6EAF2] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[12px] text-[#94A0B8] mb-1">Transport</label>
                  <select
                    value={transport}
                    onChange={(e) => setTransport(e.target.value as McpTransport)}
                    className="w-full px-3 py-2 text-[12.5px] bg-[#0B0E14] border border-[#232A38] focus:border-[#3B82F6] rounded-md text-[#E6EAF2] focus:outline-none"
                  >
                    <option value="stdio">stdio (Lokal: node / npx / python / uv)</option>
                    <option value="sse">SSE (Remote HTTP Server-Sent Events)</option>
                    <option value="http">HTTP (Streamable HTTP MCP)</option>
                  </select>
                </div>
              </div>

              {transport === 'stdio' ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[12px] text-[#94A0B8] mb-1">Command</label>
                    <input
                      type="text"
                      required
                      value={command}
                      onChange={(e) => setCommand(e.target.value)}
                      placeholder="uv / python / npx / node"
                      className="w-full px-3 py-2 font-mono text-[12.5px] bg-[#0B0E14] border border-[#232A38] focus:border-[#3B82F6] rounded-md text-[#E6EAF2] focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[12px] text-[#94A0B8] mb-1">Args (dipisahkan spasi)</label>
                    <input
                      type="text"
                      value={argsText}
                      onChange={(e) => setArgsText(e.target.value)}
                      placeholder="-y @modelcontextprotocol/server-filesystem /data"
                      className="w-full px-3 py-2 font-mono text-[12.5px] bg-[#0B0E14] border border-[#232A38] focus:border-[#3B82F6] rounded-md text-[#E6EAF2] focus:outline-none"
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-[12px] text-[#94A0B8] mb-1">Endpoint URL</label>
                  <input
                    type="url"
                    required
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://mcp.domain-anda.com/sse"
                    className="w-full px-3 py-2 font-mono text-[12.5px] bg-[#0B0E14] border border-[#232A38] focus:border-[#3B82F6] rounded-md text-[#E6EAF2] focus:outline-none"
                  />
                </div>
              )}

              {/* Env or Headers */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-[12px] text-[#94A0B8]">
                    {transport === 'stdio' ? 'Environment Variables (env)' : 'HTTP Headers'}
                  </label>
                  <button
                    type="button"
                    onClick={() => setEnvRows((r) => [...r, { key: '', value: '' }])}
                    className="inline-flex items-center gap-1 text-[11.5px] text-[#60A5FA] hover:underline cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Tambah baris</span>
                  </button>
                </div>
                {envRows.length === 0 ? (
                  <p className="text-[11.5px] text-[#68738A]">Tidak ada pasangan key/value tambahan.</p>
                ) : (
                  <div className="space-y-2">
                    {envRows.map((row, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <input
                          type="text"
                          value={row.key}
                          onChange={(e) =>
                            setEnvRows((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, key: e.target.value } : item))
                            )
                          }
                          placeholder={transport === 'stdio' ? 'ERPNEXT_URL' : 'Authorization'}
                          className="w-2/5 px-2.5 py-1.5 font-mono text-[12px] bg-[#0B0E14] border border-[#232A38] rounded-md text-[#E6EAF2] focus:outline-none focus:border-[#3B82F6]"
                        />
                        <input
                          type="text"
                          value={row.value}
                          onChange={(e) =>
                            setEnvRows((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, value: e.target.value } : item))
                            )
                          }
                          placeholder="nilai..."
                          className="flex-1 px-2.5 py-1.5 font-mono text-[12px] bg-[#0B0E14] border border-[#232A38] rounded-md text-[#E6EAF2] focus:outline-none focus:border-[#3B82F6]"
                        />
                        <button
                          type="button"
                          onClick={() => setEnvRows((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1.5 text-[#68738A] hover:text-[#F87171] cursor-pointer"
                          aria-label="Hapus baris"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </form>
          ) : (
            <div>
              <label className="block text-[12px] text-[#94A0B8] mb-1.5">
                Isi file ~/.hantyadesktop/mcp_config.json
              </label>
              <textarea
                rows={15}
                value={rawJson}
                onChange={(e) => setRawJson(e.target.value)}
                spellCheck={false}
                className="w-full p-3 font-mono text-[12px] leading-relaxed bg-[#090C11] border border-[#232A38] focus:border-[#3B82F6] rounded-md text-[#D8E0EE] focus:outline-none"
              />
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#1D2432] bg-[#0D1119] flex items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-[12.5px] font-medium text-[#94A0B8] hover:text-[#E6EAF2] rounded-md transition-colors cursor-pointer"
          >
            Batal
          </button>
          {tab === 'form' ? (
            <button
              type="submit"
              form="add-mcp-form"
              disabled={saving}
              className="px-4 py-2 text-[12.5px] font-medium text-white bg-[#2563EB] hover:bg-[#3B82F6] disabled:opacity-50 rounded-md transition-colors cursor-pointer"
            >
              {saving ? 'Menyimpan...' : 'Simpan & Hubungkan'}
            </button>
          ) : (
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveJson}
              className="px-4 py-2 text-[12.5px] font-medium text-white bg-[#2563EB] hover:bg-[#3B82F6] disabled:opacity-50 rounded-md transition-colors cursor-pointer"
            >
              {saving ? 'Menyimpan...' : 'Simpan Konfigurasi JSON'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
