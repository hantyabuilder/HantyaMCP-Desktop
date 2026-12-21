import { invoke } from '@tauri-apps/api/core';
import type {
  AgentPersona,
  AppSettings,
  ChatMessage,
  LlmEnvStatus,
  McpConfig,
  McpServerStatus,
  McpToolDefinition,
  ToolCallTrace,
  ToolExecutionResult,
} from '../types/mcp';

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

async function apiFetch<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options?.headers ?? {}) },
    ...options,
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`Invalid response from server (${res.status}): ${text.slice(0, 180)}`);
  }
  if (!res.ok) {
    const errMsg =
      typeof json === 'object' && json !== null && 'error' in json
        ? String((json as { error: unknown }).error)
        : `Request failed with HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return json as T;
}

export async function getEnvStatus(): Promise<LlmEnvStatus> {
  if (isTauriRuntime()) {
    const configPath = await invoke<string>('get_mcp_config_path');
    return {
      runtime: 'tauri',
      geminiConfiguredOnServer: false,
      configPath,
    };
  }
  return apiFetch<LlmEnvStatus>('/api/status');
}

export async function loadMcpConfig(): Promise<McpConfig> {
  if (isTauriRuntime()) {
    return invoke<McpConfig>('load_mcp_config');
  }
  return apiFetch<McpConfig>('/api/mcp/config');
}

export async function saveMcpConfig(config: McpConfig): Promise<McpConfig> {
  if (isTauriRuntime()) {
    return invoke<McpConfig>('save_mcp_config', { config });
  }
  return apiFetch<McpConfig>('/api/mcp/config', {
    method: 'PUT',
    body: JSON.stringify(config),
  });
}

export async function getMcpStatuses(): Promise<McpServerStatus[]> {
  if (isTauriRuntime()) {
    return invoke<McpServerStatus[]>('get_mcp_server_statuses');
  }
  return apiFetch<McpServerStatus[]>('/api/mcp/servers');
}

export async function connectMcpServer(serverName: string): Promise<McpServerStatus> {
  if (isTauriRuntime()) {
    return invoke<McpServerStatus>('connect_mcp_server', { serverName });
  }
  return apiFetch<McpServerStatus>(`/api/mcp/servers/${encodeURIComponent(serverName)}/connect`, {
    method: 'POST',
  });
}

export async function disconnectMcpServer(serverName: string): Promise<McpServerStatus> {
  if (isTauriRuntime()) {
    return invoke<McpServerStatus>('disconnect_mcp_server', { serverName });
  }
  return apiFetch<McpServerStatus>(`/api/mcp/servers/${encodeURIComponent(serverName)}/disconnect`, {
    method: 'POST',
  });
}

export async function restartMcpServer(serverName: string): Promise<McpServerStatus> {
  if (isTauriRuntime()) {
    return invoke<McpServerStatus>('restart_mcp_server', { serverName });
  }
  return apiFetch<McpServerStatus>(`/api/mcp/servers/${encodeURIComponent(serverName)}/restart`, {
    method: 'POST',
  });
}

export async function listAvailableTools(): Promise<McpToolDefinition[]> {
  if (isTauriRuntime()) {
    return invoke<McpToolDefinition[]>('list_available_tools');
  }
  return apiFetch<McpToolDefinition[]>('/api/mcp/tools');
}

export async function executeMcpTool(
  serverName: string,
  toolName: string,
  args: Record<string, unknown>
): Promise<ToolExecutionResult> {
  if (isTauriRuntime()) {
    return invoke<ToolExecutionResult>('execute_mcp_tool', {
      serverName,
      toolName,
      arguments: args,
    });
  }
  return apiFetch<ToolExecutionResult>('/api/mcp/tools/execute', {
    method: 'POST',
    body: JSON.stringify({ serverName, toolName, arguments: args }),
  });
}

export async function testLocalLlmEndpoint(
  baseUrl: string,
  apiKey?: string
): Promise<{ ok: boolean; models: string[]; latencyMs: number; error?: string }> {
  return apiFetch('/api/llm/test-local', {
    method: 'POST',
    body: JSON.stringify({ baseUrl, apiKey }),
  });
}

export interface AgentChatResponse {
  reply: string;
  toolTraces: ToolCallTrace[];
  modelUsed: string;
  providerUsed: 'gemini' | 'local';
}

export async function sendAgenticChat(params: {
  messages: ChatMessage[];
  persona: AgentPersona;
  prioritizedServers: string[];
  settings: AppSettings;
}): Promise<AgentChatResponse> {
  // In both Web preview and Tauri dev mode with local Express bridge,
  // Gemini requests route safely through /api/chat so server-side credentials stay protected.
  // For local OpenAI-compatible servers in pure Tauri builds without Express, direct fetch fallback works too.
  return apiFetch<AgentChatResponse>('/api/chat', {
    method: 'POST',
    body: JSON.stringify({
      messages: params.messages.map((m) => ({
        role: m.role === 'error' ? 'assistant' : m.role,
        content: m.content,
      })),
      systemInstruction: params.persona.systemPrompt,
      prioritizedServers: params.prioritizedServers,
      settings: params.settings,
    }),
  });
}
