import { Plus, RefreshCw, Server, Trash2, AlertTriangle, Code2 } from 'lucide-react';
import type { AgentPersona, AgentPersonaId, McpServerStatus } from '../types/mcp';

interface LeftSidebarProps {
  servers: McpServerStatus[];
  busyServer: string | null;
  personas: AgentPersona[];
  activePersonaId: AgentPersonaId;
  onSelectPersona: (id: AgentPersonaId) => void;
  onToggleServer: (server: McpServerStatus) => void;
  onRestartServer: (name: string) => void;
  onDeleteServer: (name: string) => void;
  onOpenAddModal: (tab?: 'form' | 'json') => void;
}

export function LeftSidebar({
  servers,
  busyServer,
  personas,
  activePersonaId,
  onSelectPersona,
  onToggleServer,
  onRestartServer,
  onDeleteServer,
  onOpenAddModal,
}: LeftSidebarProps) {
  const connectedCount = servers.filter((s) => s.status === 'connected').length;
  const totalActiveTools = servers.reduce((acc, s) => acc + s.toolCount, 0);

  return (
    <aside className="flex flex-col h-full bg-[#10141D] border-r border-[#232A38] overflow-hidden">
      {/* MCP Servers Section */}
      <div className="flex-1 min-h-0 flex flex-col">
        <div className="px-4 pt-4 pb-3 border-b border-[#1D2432]">
          <div className="flex items-center justify-between gap-2 mb-1">
            <h2 className="font-display text-[13px] font-semibold text-[#E6EAF2]">MCP Servers</h2>
            <span className="font-mono text-[11px] tabular-nums text-[#68738A]">
              {connectedCount}/{servers.length} aktif · {totalActiveTools} tools
            </span>
          </div>
          <p className="text-[12px] text-[#7D89A1]">Kelola proses stdio lokal & endpoint HTTP/SSE.</p>

          <div className="flex items-center gap-2 mt-3">
            <button
              type="button"
              onClick={() => onOpenAddModal('form')}
              className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-[12.5px] font-medium text-white bg-[#2563EB] hover:bg-[#3B82F6] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#60A5FA]"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>Tambah MCP Server</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenAddModal('json')}
              title="Edit mcp_config.json mentah"
              className="p-2 text-[#94A0B8] hover:text-[#E6EAF2] bg-[#161B26] hover:bg-[#1E2534] border border-[#232A38] rounded-md transition-colors shrink-0 cursor-pointer"
              aria-label="Edit mcp_config.json mentah"
            >
              <Code2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[#1A202E]">
          {servers.length === 0 ? (
            <div className="px-4 py-8 text-center">
              <Server className="w-6 h-6 text-[#4B5568] mx-auto mb-2" />
              <p className="text-[13px] font-medium text-[#CBD5E1] mb-1">Belum ada MCP Server</p>
              <p className="text-[12px] text-[#68738A] mb-3">
                Tambahkan server lokal stdio atau remote HTTP/SSE untuk mulai memanggil tools.
              </p>
              <button
                type="button"
                onClick={() => onOpenAddModal('form')}
                className="text-[12px] font-medium text-[#60A5FA] hover:underline cursor-pointer"
              >
                Pasang dari template
              </button>
            </div>
          ) : (
            servers.map((server) => {
              const isBusy = busyServer === server.name;
              const isConnected = server.status === 'connected';
              const isError = server.status === 'error';

              return (
                <div
                  key={server.name}
                  className="px-4 py-3 hover:bg-[#141925] transition-colors group"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            isConnected
                              ? 'bg-[#22C55E]'
                              : isError
                                ? 'bg-[#EF4444]'
                                : 'bg-[#4B5568]'
                          }`}
                          aria-hidden="true"
                        />
                        <span className="font-mono text-[12.5px] font-medium text-[#E6EAF2] truncate">
                          {server.name}
                        </span>
                      </div>

                      <div className="mt-1 flex items-center gap-1.5 text-[11.5px] text-[#7D89A1] pl-4">
                        <span className={isConnected ? 'text-[#4ADE80]' : isError ? 'text-[#F87171]' : 'text-[#7D89A1]'}>
                          {isBusy
                            ? 'Memproses...'
                            : isConnected
                              ? 'Terhubung'
                              : isError
                                ? 'Error'
                                : 'Terputus'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{server.toolCount} tools</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{server.transport}</span>
                      </div>
                    </div>

                    {/* Toggle On/Off Switch */}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={isConnected}
                      aria-label={`Toggle koneksi ${server.name}`}
                      disabled={isBusy}
                      onClick={() => onToggleServer(server)}
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-50 ${
                        isConnected
                          ? 'bg-[#16A34A] border-[#22C55E]/50'
                          : 'bg-[#1C2332] border-[#2E374B]'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
                          isConnected ? 'translate-x-4' : 'translate-x-0.5'
                        }`}
                      />
                    </button>
                  </div>

                  {server.commandPreview && (
                    <p
                      className="mt-1.5 pl-4 font-mono text-[11px] text-[#5C677D] truncate"
                      title={server.commandPreview}
                    >
                      {server.commandPreview}
                    </p>
                  )}

                  {isError && server.error && (
                    <div className="mt-2 ml-4 p-2 rounded border border-[#5B2121] bg-[#211316] text-[11px] text-[#FCA5A5] flex items-start gap-1.5 leading-snug">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#F87171]" />
                      <span className="break-words min-w-0">{server.error}</span>
                    </div>
                  )}

                  <div className="mt-2 pl-4 flex items-center gap-3 text-[11px] text-[#68738A]">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onRestartServer(server.name)}
                      className="inline-flex items-center gap-1 hover:text-[#CBD5E1] transition-colors cursor-pointer disabled:opacity-40"
                    >
                      <RefreshCw className={`w-3 h-3 ${isBusy ? 'animate-spin' : ''}`} />
                      <span>Restart</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onDeleteServer(server.name)}
                      className="inline-flex items-center gap-1 hover:text-[#F87171] transition-colors cursor-pointer disabled:opacity-40"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Hapus</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Multi-Agent Persona Selector */}
      <div className="border-t border-[#232A38] bg-[#0D1119] shrink-0">
        <div className="px-4 pt-3 pb-2">
          <h2 className="font-display text-[13px] font-semibold text-[#E6EAF2]">Persona Agen</h2>
        </div>
        <div className="px-2 pb-3 space-y-0.5">
          {personas.map((persona) => {
            const active = persona.id === activePersonaId;
            return (
              <button
                key={persona.id}
                type="button"
                onClick={() => onSelectPersona(persona.id)}
                className={`w-full text-left px-3 py-2 rounded-md transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#1A2438] text-[#F1F5F9] border border-[#2F4670]'
                    : 'text-[#94A0B8] hover:text-[#E6EAF2] hover:bg-[#141925] border border-transparent'
                }`}
              >
                <div className="text-[12.5px] font-medium truncate">{persona.name}</div>
                <div className={`text-[11px] truncate mt-0.5 ${active ? 'text-[#93C5FD]' : 'text-[#68738A]'}`}>
                  {persona.description}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </aside>
  );
}
