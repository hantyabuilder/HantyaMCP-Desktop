export type McpTransport = 'stdio' | 'http' | 'sse';

export interface McpServerEntry {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  transport?: McpTransport;
  headers?: Record<string, string>;
  disabled?: boolean;
  description?: string;
}

export interface McpConfig {
  mcpServers: Record<string, McpServerEntry>;
}

export interface McpServerStatus {
  name: string;
  transport: McpTransport;
  status: 'connected' | 'disconnected' | 'connecting' | 'error';
  toolCount: number;
  error: string | null;
  protocolVersion: string | null;
  lastConnectedAt: string | null;
  commandPreview: string;
  stderrTail: string[];
}

export interface McpToolDefinition {
  serverName: string;
  name: string;
  description: string;
  inputSchema: {
    type?: string;
    properties?: Record<
      string,
      {
        type?: string;
        description?: string;
        enum?: string[];
        default?: unknown;
      }
    >;
    required?: string[];
    [key: string]: unknown;
  };
}

export interface ToolExecutionResult {
  serverName: string;
  toolName: string;
  success: boolean;
  durationMs: number;
  output: unknown;
  isError: boolean;
  rawError: string | null;
}

export type LlmProvider = 'gemini' | 'local';

export interface AppSettings {
  provider: LlmProvider;
  geminiModel: string;
  localBaseUrl: string;
  localModel: string;
  localApiKey: string;
  maxToolSteps: number;
}

export type AgentPersonaId = 'general' | 'erp' | 'ads' | 'engineer';

export interface AgentPersona {
  id: AgentPersonaId;
  name: string;
  shortName: string;
  description: string;
  systemPrompt: string;
  suggestedPrompts: string[];
}

export interface ToolCallTrace {
  id: string;
  serverName: string;
  toolName: string;
  arguments: Record<string, unknown>;
  result?: unknown;
  isError?: boolean;
  durationMs?: number;
  status: 'running' | 'success' | 'error';
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'error';
  content: string;
  timestamp: string;
  personaId?: AgentPersonaId;
  prioritizedServers?: string[];
  toolTraces?: ToolCallTrace[];
  modelUsed?: string;
  providerUsed?: LlmProvider;
}

export interface ServerPreset {
  id: string;
  name: string;
  label: string;
  description: string;
  transport: McpTransport;
  entry: McpServerEntry;
}

export interface LlmEnvStatus {
  runtime: 'tauri' | 'web';
  geminiConfiguredOnServer: boolean;
  configPath: string;
}
