import { useCallback, useEffect, useState } from 'react';
import { PanelLeft, PanelRight, Plus } from 'lucide-react';
import { AGENT_PERSONAS } from './data/presets';
import {
  connectMcpServer,
  disconnectMcpServer,
  getEnvStatus,
  getMcpStatuses,
  listAvailableTools,
  loadMcpConfig,
  restartMcpServer,
  saveMcpConfig,
  sendAgenticChat,
} from './lib/mcpClient';
import type {
  AgentPersonaId,
  AppSettings,
  ChatMessage,
  LlmEnvStatus,
  McpConfig,
  McpServerStatus,
  McpToolDefinition,
} from './types/mcp';
import { LeftSidebar } from './components/LeftSidebar';
import { ChatPanel } from './components/ChatPanel';
import { RightInspector } from './components/RightInspector';
import { AddServerModal } from './components/AddServerModal';

const SETTINGS_KEY = 'hantyamcp_settings_v1';
const PERSONA_KEY = 'hantyamcp_persona_v1';
const CHAT_KEY = 'hantyamcp_chat_v1';

const DEFAULT_SETTINGS: AppSettings = {
  provider: 'gemini',
  geminiModel: 'gemini-2.5-flash',
  localBaseUrl: 'http://localhost:8080/v1',
  localModel: 'llama-3.1-8b-instruct',
  localApiKey: '',
  maxToolSteps: 8,
};

function formatTime(): string {
  return new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}

export default function App() {
  const [config, setConfig] = useState<McpConfig>({ mcpServers: {} });
  const [servers, setServers] = useState<McpServerStatus[]>([]);
  const [tools, setTools] = useState<McpToolDefinition[]>([]);
  const [envStatus, setEnvStatus] = useState<LlmEnvStatus | null>(null);
  const [busyServer, setBusyServer] = useState<string | null>(null);

  const [personaId, setPersonaId] = useState<AgentPersonaId>(() => {
    try {
      const saved = localStorage.getItem(PERSONA_KEY) as AgentPersonaId | null;
      if (saved && AGENT_PERSONAS.some((p) => p.id === saved)) return saved;
    } catch {
      // ignore storage errors
    }
    return 'general';
  });

  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<AppSettings>) };
      }
    } catch {
      // ignore
    }
    return DEFAULT_SETTINGS;
  });

  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    try {
      const raw = localStorage.getItem(CHAT_KEY);
      if (raw) return JSON.parse(raw) as ChatMessage[];
    } catch {
      // ignore
    }
    return [];
  });

  const [isSending, setIsSending] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState<'form' | 'json'>('form');
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const activePersona = AGENT_PERSONAS.find((p) => p.id === personaId) ?? AGENT_PERSONAS[0];

  const refreshMcpState = useCallback(async () => {
    try {
      const [cfg, srvs, tls] = await Promise.all([
        loadMcpConfig(),
        getMcpStatuses(),
        listAvailableTools(),
      ]);
      setConfig(cfg);
      setServers(srvs);
      setTools(tls);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    getEnvStatus()
      .then((st) => setEnvStatus(st))
      .catch(() => undefined);
    refreshMcpState();
  }, [refreshMcpState]);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  useEffect(() => {
    try {
      localStorage.setItem(PERSONA_KEY, personaId);
    } catch {
      // ignore
    }
  }, [personaId]);

  useEffect(() => {
    try {
      localStorage.setItem(CHAT_KEY, JSON.stringify(messages.slice(-40)));
    } catch {
      // ignore
    }
  }, [messages]);

  const handleToggleServer = async (srv: McpServerStatus) => {
    setBusyServer(srv.name);
    setBannerError(null);
    try {
      if (srv.status === 'connected') {
        await disconnectMcpServer(srv.name);
      } else {
        await connectMcpServer(srv.name);
      }
      await refreshMcpState();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyServer(null);
    }
  };

  const handleRestartServer = async (name: string) => {
    setBusyServer(name);
    setBannerError(null);
    try {
      await restartMcpServer(name);
      await refreshMcpState();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyServer(null);
    }
  };

  const handleDeleteServer = async (name: string) => {
    setBusyServer(name);
    setBannerError(null);
    try {
      await disconnectMcpServer(name);
      const nextServers = { ...config.mcpServers };
      delete nextServers[name];
      await saveMcpConfig({ mcpServers: nextServers });
      await refreshMcpState();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyServer(null);
    }
  };

  const handleSaveConfig = async (nextConfig: McpConfig, connectName?: string) => {
    await saveMcpConfig(nextConfig);
    if (connectName) {
      setBusyServer(connectName);
      try {
        await connectMcpServer(connectName);
      } finally {
        setBusyServer(null);
      }
    }
    await refreshMcpState();
  };

  const handleSendMessage = async (text: string, prioritizedServers: string[]) => {
    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: formatTime(),
      personaId: activePersona.id,
      prioritizedServers,
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setIsSending(true);

    try {
      const response = await sendAgenticChat({
        messages: nextHistory,
        persona: activePersona,
        prioritizedServers,
        settings,
      });

      const assistantMsg: ChatMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        content: response.reply,
        timestamp: formatTime(),
        personaId: activePersona.id,
        toolTraces: response.toolTraces,
        modelUsed: response.modelUsed,
        providerUsed: response.providerUsed,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      const errorMsg: ChatMessage = {
        id: `e_${Date.now()}`,
        role: 'error',
        content: err instanceof Error ? err.message : String(err),
        timestamp: formatTime(),
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      setIsSending(false);
    }
  };

  const openModal = (tab: 'form' | 'json' = 'form') => {
    setModalTab(tab);
    setModalOpen(true);
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0B0E14] text-[#E6EAF2] overflow-hidden">
      {/* Clean 3-Zone Top Bar */}
      <header className="h-12 px-4 border-b border-[#232A38] bg-[#10141D] flex items-center justify-between gap-8 shrink-0">
        {/* Zone 1: Single-line brand wordmark */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setLeftOpen((o) => !o)}
            aria-label="Toggle sidebar kiri"
            className="p-1.5 text-[#7D89A1] hover:text-[#E6EAF2] rounded-md hover:bg-[#192030] transition-colors cursor-pointer"
          >
            <PanelLeft className="w-4 h-4" />
          </button>
          <span className="font-display text-[15px] font-bold tracking-tight text-[#F8FAFC] whitespace-nowrap shrink-0">
            HantyaMCP Desktop
          </span>
        </div>

        {/* Zone 2: Minimal single-line workspace navigation */}
        <nav className="hidden md:flex items-center gap-6 text-[13px] font-medium text-[#8B97AD]">
          <button
            type="button"
            onClick={() => setLeftOpen(true)}
            className="hover:text-[#F1F5F9] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Servers
          </button>
          <button
            type="button"
            onClick={() => openModal('json')}
            className="hover:text-[#F1F5F9] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Konfigurasi JSON
          </button>
          <button
            type="button"
            onClick={() => setRightOpen(true)}
            className="hover:text-[#F1F5F9] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Inspector
          </button>
        </nav>

        {/* Zone 3: Primary action */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => openModal('form')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-white bg-[#2563EB] hover:bg-[#3B82F6] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Tambah Server</span>
          </button>
          <button
            type="button"
            onClick={() => setRightOpen((o) => !o)}
            aria-label="Toggle panel kanan"
            className="p-1.5 text-[#7D89A1] hover:text-[#E6EAF2] rounded-md hover:bg-[#192030] transition-colors cursor-pointer"
          >
            <PanelRight className="w-4 h-4" />
          </button>
        </div>
      </header>

      {bannerError && (
        <div className="px-4 py-2 bg-[#231417] border-b border-[#5B2121] text-[12px] text-[#FCA5A5] flex items-center justify-between gap-4 shrink-0">
          <span className="truncate">{bannerError}</span>
          <button
            type="button"
            onClick={() => setBannerError(null)}
            className="text-[#F87171] hover:underline shrink-0 cursor-pointer"
          >
            Tutup
          </button>
        </div>
      )}

      {/* 3-Column Workstation */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {leftOpen && (
          <div className="w-[276px] shrink-0 h-full hidden sm:block">
            <LeftSidebar
              servers={servers}
              busyServer={busyServer}
              personas={AGENT_PERSONAS}
              activePersonaId={personaId}
              onSelectPersona={setPersonaId}
              onToggleServer={handleToggleServer}
              onRestartServer={handleRestartServer}
              onDeleteServer={handleDeleteServer}
              onOpenAddModal={openModal}
            />
          </div>
        )}

        <div className="flex-1 min-w-0 h-full">
          <ChatPanel
            messages={messages}
            persona={activePersona}
            servers={servers}
            settings={settings}
            isSending={isSending}
            onSendMessage={handleSendMessage}
            onClearChat={() => setMessages([])}
          />
        </div>

        {rightOpen && (
          <div className="w-[324px] shrink-0 h-full hidden lg:block">
            <RightInspector
              tools={tools}
              settings={settings}
              envStatus={envStatus}
              onUpdateSettings={setSettings}
              onOpenJsonEditor={() => openModal('json')}
            />
          </div>
        )}
      </div>

      <AddServerModal
        open={modalOpen}
        initialTab={modalTab}
        currentConfig={config}
        onClose={() => setModalOpen(false)}
        onSaveConfig={handleSaveConfig}
      />
    </div>
  );
}
