import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, Loader2, RotateCcw, Terminal, X, AlertCircle } from 'lucide-react';
import type { AgentPersona, AppSettings, ChatMessage, McpServerStatus } from '../types/mcp';
import { MarkdownContent } from './MarkdownContent';
import { ToolCallCard } from './ToolCallCard';

interface ChatPanelProps {
  messages: ChatMessage[];
  persona: AgentPersona;
  servers: McpServerStatus[];
  settings: AppSettings;
  isSending: boolean;
  onSendMessage: (text: string, prioritizedServers: string[]) => void;
  onClearChat: () => void;
}

export function ChatPanel({
  messages,
  persona,
  servers,
  settings,
  isSending,
  onSendMessage,
  onClearChat,
}: ChatPanelProps) {
  const [input, setInput] = useState('');
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, isSending]);

  const activeToolCount = servers.reduce((sum, s) => sum + s.toolCount, 0);

  // Extract explicit @ServerName references currently inside the draft text
  const detectedMentions = useMemo(() => {
    const names = new Set<string>();
    const known = new Map(servers.map((s) => [s.name.toLowerCase(), s.name]));
    const regex = /@([a-zA-Z0-9._-]+)/g;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(input)) !== null) {
      const match = known.get(m[1].toLowerCase());
      if (match) names.add(match);
    }
    return Array.from(names);
  }, [input, servers]);

  const filteredMentionServers = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    return servers.filter((s) => s.name.toLowerCase().includes(q));
  }, [mentionQuery, servers]);

  const handleInputChange = (val: string) => {
    setInput(val);
    const cursorPos = textareaRef.current?.selectionStart ?? val.length;
    const beforeCursor = val.slice(0, cursorPos);
    const match = beforeCursor.match(/(?:^|\s)@([a-zA-Z0-9._-]*)$/);
    if (match) {
      setMentionQuery(match[1]);
      setMentionIndex(0);
    } else {
      setMentionQuery(null);
    }
  };

  const applyMention = (serverName: string) => {
    const textarea = textareaRef.current;
    const cursorPos = textarea?.selectionStart ?? input.length;
    const before = input.slice(0, cursorPos);
    const after = input.slice(cursorPos);
    const replaced = before.replace(/@([a-zA-Z0-9._-]*)$/, `@${serverName} `);
    setInput(replaced + after);
    setMentionQuery(null);
    requestAnimationFrame(() => {
      textarea?.focus();
      const nextPos = replaced.length;
      textarea?.setSelectionRange(nextPos, nextPos);
    });
  };

  const removeMentionFromInput = (serverName: string) => {
    const pattern = new RegExp(`@${serverName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s?`, 'g');
    setInput((prev) => prev.replace(pattern, ''));
    textareaRef.current?.focus();
  };

  const handleSubmit = () => {
    const trimmed = input.trim();
    if (!trimmed || isSending) return;
    onSendMessage(trimmed, detectedMentions);
    setInput('');
    setMentionQuery(null);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionQuery !== null && filteredMentionServers.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMentionIndex((i) => (i + 1) % filteredMentionServers.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMentionIndex((i) => (i - 1 + filteredMentionServers.length) % filteredMentionServers.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        applyMention(filteredMentionServers[mentionIndex].name);
        return;
      }
      if (e.key === 'Escape') {
        setMentionQuery(null);
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const activeModelLabel =
    settings.provider === 'local' ? settings.localModel : settings.geminiModel;

  return (
    <main className="flex flex-col h-full bg-[#0B0E14] min-w-0 overflow-hidden">
      {/* Compact Workspace Sub-Header */}
      <div className="px-6 py-3 border-b border-[#1D2432] flex items-center justify-between gap-4 shrink-0 bg-[#0D1017]">
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="font-display text-[15px] font-semibold text-[#F1F5F9] truncate">
              {persona.name}
            </h1>
            <span className="text-[#4B5568]" aria-hidden="true">
              ·
            </span>
            <span className="font-mono text-[12px] text-[#7D89A1] truncate">
              {activeModelLabel}
            </span>
          </div>
          <p className="text-[12px] text-[#68738A] truncate">
            {activeToolCount} MCP tools siap dipanggil · Ketik @NamaServer untuk memprioritaskan server
          </p>
        </div>

        <button
          type="button"
          onClick={onClearChat}
          disabled={messages.length === 0 || isSending}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-[#94A0B8] hover:text-[#E6EAF2] bg-[#141925] hover:bg-[#1C2332] border border-[#232A38] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Percakapan Baru</span>
        </button>
      </div>

      {/* Chat Stream */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-6 py-6">
        {messages.length === 0 ? (
          <div className="max-w-2xl mx-auto h-full flex flex-col justify-center py-8">
            <div className="mb-6">
              <div className="w-10 h-10 rounded-lg bg-[#141A26] border border-[#232A38] flex items-center justify-center mb-4">
                <Terminal className="w-5 h-5 text-[#60A5FA]" />
              </div>
              <h2 className="font-display text-[22px] font-semibold text-[#F1F5F9] tracking-tight mb-2 text-balance">
                Mulai sesi agen dengan {persona.name}
              </h2>
              <p className="text-[14px] text-[#8B97AD] leading-relaxed max-w-[60ch]">
                {persona.description} Saat AI memerlukan data atau kalkulasi nyata, pemanggilan tool MCP akan tampil sebagai kartu lipat berisi argumen dan respons JSON.
              </p>
            </div>

            <div className="space-y-2">
              <div className="text-[12px] font-medium text-[#68738A] mb-2">Contoh perintah</div>
              {persona.suggestedPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => {
                    setInput(prompt);
                    textareaRef.current?.focus();
                  }}
                  className="w-full text-left px-4 py-3 rounded-lg border border-[#202736] bg-[#111621] hover:bg-[#161C2A] hover:border-[#32405B] text-[13.5px] text-[#CBD5E1] transition-colors cursor-pointer"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="max-w-3xl mx-auto space-y-6 pb-4">
            {messages.map((msg) => {
              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="flex flex-col items-end">
                    <div className="max-w-[85%] rounded-lg px-4 py-3 bg-[#1A263C] border border-[#2B3F63] text-[14px] leading-relaxed text-[#F1F5F9] whitespace-pre-wrap">
                      {msg.content}
                    </div>
                    <div className="mt-1.5 flex items-center gap-2 text-[11px] text-[#68738A]">
                      {msg.prioritizedServers && msg.prioritizedServers.length > 0 && (
                        <>
                          <span className="font-mono text-[#60A5FA]">
                            Prioritas: {msg.prioritizedServers.map((s) => `@${s}`).join(', ')}
                          </span>
                          <span aria-hidden="true">·</span>
                        </>
                      )}
                      <span className="tabular-nums">{msg.timestamp}</span>
                    </div>
                  </div>
                );
              }

              if (msg.role === 'error') {
                return (
                  <div
                    key={msg.id}
                    className="rounded-lg border border-[#5B2121] bg-[#1C1215] px-4 py-3 flex items-start gap-3"
                  >
                    <AlertCircle className="w-4 h-4 text-[#F87171] shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-[#FCA5A5] mb-0.5">
                        Gagal memproses permintaan
                      </div>
                      <p className="text-[13px] text-[#F2B8B8] leading-relaxed break-words">
                        {msg.content}
                      </p>
                    </div>
                  </div>
                );
              }

              return (
                <div key={msg.id} className="space-y-3">
                  <div className="flex items-center gap-2 text-[12px] text-[#7D89A1]">
                    <span className="font-medium text-[#E6EAF2]">{persona.shortName}</span>
                    {msg.modelUsed && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-[11.5px]">{msg.modelUsed}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{msg.timestamp}</span>
                  </div>

                  {msg.toolTraces && msg.toolTraces.length > 0 && (
                    <div className="space-y-2">
                      {msg.toolTraces.map((trace) => (
                        <ToolCallCard key={trace.id} trace={trace} />
                      ))}
                    </div>
                  )}

                  <div className="pl-0.5">
                    <MarkdownContent content={msg.content} />
                  </div>
                </div>
              );
            })}

            {isSending && (
              <div className="flex items-center gap-2.5 text-[13px] text-[#94A0B8] py-2">
                <Loader2 className="w-4 h-4 animate-spin text-[#60A5FA]" />
                <span>Menjalankan loop agen & memeriksa MCP tools...</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Composer */}
      <div className="px-6 pb-5 pt-3 border-t border-[#1A202E] bg-[#0B0E14] shrink-0">
        <div className="max-w-3xl mx-auto relative">
          {/* @NamaServer Autocomplete Popover */}
          {mentionQuery !== null && filteredMentionServers.length > 0 && (
            <div
              role="listbox"
              aria-label="Pilih MCP Server prioritas"
              className="absolute bottom-full left-0 right-0 mb-2 rounded-lg border border-[#2A3346] bg-[#141925] shadow-xl overflow-hidden z-20"
            >
              <div className="px-3 py-1.5 text-[11px] text-[#68738A] border-b border-[#1F2736]">
                Prioritaskan MCP Server
              </div>
              {filteredMentionServers.map((srv, idx) => (
                <button
                  key={srv.name}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyMention(srv.name);
                  }}
                  className={`w-full px-3 py-2 flex items-center justify-between text-left transition-colors cursor-pointer ${
                    idx === mentionIndex ? 'bg-[#1F2A3F] text-[#F1F5F9]' : 'text-[#CBD5E1] hover:bg-[#192131]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        srv.status === 'connected'
                          ? 'bg-[#22C55E]'
                          : srv.status === 'error'
                            ? 'bg-[#EF4444]'
                            : 'bg-[#4B5568]'
                      }`}
                    />
                    <span className="font-mono text-[12.5px] font-medium truncate">@{srv.name}</span>
                  </div>
                  <span className="text-[11px] text-[#7D89A1] tabular-nums shrink-0">
                    {srv.status === 'connected' ? `${srv.toolCount} tools` : srv.status}
                  </span>
                </button>
              ))}
            </div>
          )}

          <div className="rounded-lg border border-[#263042] focus-within:border-[#3B82F6] bg-[#121722] transition-colors">
            {detectedMentions.length > 0 && (
              <div className="px-3 pt-2.5 flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-[#68738A]">Server prioritas:</span>
                {detectedMentions.map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => removeMentionFromInput(name)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#1A2942] border border-[#2D4770] font-mono text-[11px] text-[#93C5FD] hover:bg-[#223557] transition-colors cursor-pointer"
                  >
                    <span>@{name}</span>
                    <X className="w-3 h-3" />
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-end gap-2 p-2.5">
              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(e) => {
                  handleInputChange(e.target.value);
                  e.target.style.height = 'auto';
                  e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`;
                }}
                onKeyDown={handleKeyDown}
                placeholder={`Tanya ${persona.shortName}... ketik @ untuk pilih MCP server`}
                className="flex-1 bg-transparent text-[14px] text-[#E6EAF2] placeholder-[#5C677D] resize-none focus:outline-none leading-relaxed max-h-40 px-1.5 py-1"
              />
              <button
                type="button"
                onClick={handleSubmit}
                disabled={!input.trim() || isSending}
                aria-label="Kirim pesan"
                className="h-9 w-9 rounded-md bg-[#2563EB] hover:bg-[#3B82F6] disabled:bg-[#1E2635] disabled:text-[#525E75] text-white flex items-center justify-center transition-colors shrink-0 cursor-pointer disabled:cursor-not-allowed"
              >
                {isSending ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ArrowUp className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>

          <div className="mt-2 flex items-center justify-between text-[11px] text-[#5C677D]">
            <span>Enter untuk kirim · Shift+Enter baris baru</span>
            <span>{settings.provider === 'local' ? 'Local OpenAI-Compatible' : 'Google Gemini API'}</span>
          </div>
        </div>
      </div>
    </main>
  );
}
