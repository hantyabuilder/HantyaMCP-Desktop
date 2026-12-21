import dotenv from 'dotenv';
dotenv.config();

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { GoogleGenAI } from '@google/genai';
import express, { type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';

const PORT = Number(process.env.PORT || 3000);
const PROTOCOL_VERSION = '2024-11-05';
const RPC_TIMEOUT_MS = 25000;
const STDERR_LIMIT = 25;
const ALLOWED_STDIO_COMMANDS = new Set(['node', 'npx', 'python', 'python3', 'uv', 'uvx']);

interface McpServerEntry {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  transport?: 'stdio' | 'http' | 'sse';
  headers?: Record<string, string>;
  disabled?: boolean;
  description?: string;
}

interface McpConfig {
  mcpServers: Record<string, McpServerEntry>;
}

interface McpToolDefinition {
  serverName: string;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

interface McpServerStatus {
  name: string;
  transport: 'stdio' | 'http' | 'sse';
  status: 'connected' | 'disconnected' | 'connecting' | 'error';
  toolCount: number;
  error: string | null;
  protocolVersion: string | null;
  lastConnectedAt: string | null;
  commandPreview: string;
  stderrTail: string[];
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: NodeJS.Timeout;
}

interface ActiveSession {
  transport: 'stdio' | 'http' | 'sse';
  sendRequest: (method: string, params: Record<string, unknown>) => Promise<unknown>;
  sendNotification: (method: string, params: Record<string, unknown>) => Promise<void>;
  getStderrTail: () => string[];
  shutdown: () => Promise<void>;
}

interface ConnectedServer {
  session: ActiveSession;
  tools: McpToolDefinition[];
  protocolVersion: string | null;
  connectedAt: string;
}

interface ToolCallTrace {
  id: string;
  serverName: string;
  toolName: string;
  arguments: Record<string, unknown>;
  result?: unknown;
  isError?: boolean;
  durationMs?: number;
  status: 'running' | 'success' | 'error';
}

function resolveSafeConfigPaths(): { dir: string; file: string } {
  const homeDir = os.homedir();
  const preferred = path.join(homeDir, '.hantyadesktop');
  return {
    dir: path.resolve(preferred),
    file: path.resolve(preferred, 'mcp_config.json'),
  };
}

let activeConfigPath = resolveSafeConfigPaths();

async function ensureConfigFile(): Promise<McpConfig> {
  const builtInServerScript = path.resolve(process.cwd(), 'mcp-servers', 'hantya-toolkit-mcp.mjs');
  const defaultConfig: McpConfig = {
    mcpServers: {
      'hantya-toolkit': {
        command: 'node',
        args: [builtInServerScript],
        env: {},
        description: 'Real built-in stdio MCP server for runtime diagnostics, ERP margin, ads audit, and JSON schema checks.',
      },
    },
  };

  try {
    await fs.mkdir(activeConfigPath.dir, { recursive: true });
    const raw = await fs.readFile(activeConfigPath.file, 'utf8');
    const parsed = JSON.parse(raw) as McpConfig;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.mcpServers !== 'object') {
      throw new Error('Invalid mcpServers root object');
    }
    return parsed;
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EACCES' || code === 'EROFS') {
      const fallbackDir = path.resolve(process.cwd(), '.hantyadesktop');
      activeConfigPath = { dir: fallbackDir, file: path.join(fallbackDir, 'mcp_config.json') };
      await fs.mkdir(activeConfigPath.dir, { recursive: true });
    }
    try {
      const existing = await fs.readFile(activeConfigPath.file, 'utf8');
      const parsed = JSON.parse(existing) as McpConfig;
      if (parsed && typeof parsed.mcpServers === 'object') {
        return parsed;
      }
    } catch {
      // Seed default real local MCP server config on first run
    }
    await fs.writeFile(activeConfigPath.file, JSON.stringify(defaultConfig, null, 2), 'utf8');
    return defaultConfig;
  }
}

function validateServerName(name: string): void {
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(name)) {
    throw new Error('Nama server hanya boleh berisi huruf, angka, "-", "_", atau "." (maks 64 karakter).');
  }
}

function validateRemoteUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`URL tidak valid: ${rawUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('URL harus menggunakan protokol http:// atau https://.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === '169.254.169.254' ||
    hostname === 'metadata.google.internal' ||
    hostname.startsWith('169.254.')
  ) {
    throw new Error('Alamat metadata link-local diblokir demi keamanan.');
  }
  return parsed;
}

function resolveTransport(entry: McpServerEntry): 'stdio' | 'http' | 'sse' {
  if (entry.transport === 'sse' || entry.transport === 'http' || entry.transport === 'stdio') {
    return entry.transport;
  }
  return entry.url && !entry.command ? 'http' : 'stdio';
}

function validateServerEntry(entry: McpServerEntry): void {
  const transport = resolveTransport(entry);
  if (transport === 'stdio') {
    const cmd = (entry.command ?? '').trim();
    if (!cmd) {
      throw new Error('MCP server stdio wajib memiliki field "command".');
    }
    const baseCmd = path.basename(cmd);
    if (!ALLOWED_STDIO_COMMANDS.has(baseCmd)) {
      throw new Error(
        `Pada mode web preview, command stdio dibatasi ke: ${Array.from(ALLOWED_STDIO_COMMANDS).join(', ')}. Gunakan build Tauri desktop untuk binary kustom.`
      );
    }
    if (entry.args && !Array.isArray(entry.args)) {
      throw new Error('Field "args" harus berupa array string.');
    }
  } else {
    const url = (entry.url ?? '').trim();
    if (!url) {
      throw new Error('MCP server HTTP/SSE wajib memiliki field "url".');
    }
    validateRemoteUrl(url);
  }
}

class BridgeMcpManager {
  private config: McpConfig = { mcpServers: {} };
  private connected = new Map<string, ConnectedServer>();
  private errors = new Map<string, string>();

  async init(): Promise<void> {
    this.config = await ensureConfigFile();
    // Auto-connect the real built-in local MCP server if configured and enabled
    const builtIn = this.config.mcpServers['hantya-toolkit'];
    if (builtIn && !builtIn.disabled) {
      try {
        await this.connect('hantya-toolkit');
      } catch {
        // Keep error state visible in sidebar
      }
    }
  }

  async loadConfig(): Promise<McpConfig> {
    this.config = await ensureConfigFile();
    return this.config;
  }

  async saveConfig(next: McpConfig): Promise<McpConfig> {
    if (!next || typeof next !== 'object' || !next.mcpServers || typeof next.mcpServers !== 'object' || Array.isArray(next.mcpServers)) {
      throw new Error('Format konfigurasi harus berupa objek JSON dengan properti "mcpServers".');
    }
    for (const [name, entry] of Object.entries(next.mcpServers)) {
      validateServerName(name);
      validateServerEntry(entry);
    }

    await fs.mkdir(activeConfigPath.dir, { recursive: true });
    await fs.writeFile(activeConfigPath.file, JSON.stringify(next, null, 2), 'utf8');

    for (const activeName of Array.from(this.connected.keys())) {
      if (!(activeName in next.mcpServers)) {
        await this.disconnect(activeName);
      }
    }
    for (const errName of Array.from(this.errors.keys())) {
      if (!(errName in next.mcpServers)) {
        this.errors.delete(errName);
      }
    }

    this.config = next;
    return next;
  }

  private buildStatus(name: string, entry: McpServerEntry): McpServerStatus {
    const transport = resolveTransport(entry);
    const conn = this.connected.get(name);
    const err = this.errors.get(name) ?? null;
    const commandPreview =
      transport === 'stdio'
        ? [entry.command ?? '', ...(entry.args ?? [])].filter(Boolean).join(' ')
        : entry.url ?? '';

    return {
      name,
      transport,
      status: conn ? 'connected' : err ? 'error' : 'disconnected',
      toolCount: conn ? conn.tools.length : 0,
      error: err,
      protocolVersion: conn?.protocolVersion ?? null,
      lastConnectedAt: conn?.connectedAt ?? null,
      commandPreview,
      stderrTail: conn ? conn.session.getStderrTail() : [],
    };
  }

  async getStatuses(): Promise<McpServerStatus[]> {
    await this.loadConfig();
    return Object.entries(this.config.mcpServers).map(([name, entry]) => this.buildStatus(name, entry));
  }

  listTools(): McpToolDefinition[] {
    const all: McpToolDefinition[] = [];
    for (const serverName of Array.from(this.connected.keys()).sort()) {
      const server = this.connected.get(serverName);
      if (server) {
        all.push(...server.tools);
      }
    }
    return all;
  }

  async connect(serverName: string): Promise<McpServerStatus> {
    validateServerName(serverName);
    await this.loadConfig();
    const entry = this.config.mcpServers[serverName];
    if (!entry) {
      throw new Error(`MCP server "${serverName}" tidak ditemukan di mcp_config.json.`);
    }
    validateServerEntry(entry);

    await this.disconnect(serverName);
    this.errors.delete(serverName);

    const transport = resolveTransport(entry);
    let session: ActiveSession | null = null;
    try {
      session = transport === 'stdio' ? this.spawnStdio(entry) : this.createHttpSession(entry, transport);
      const initResult = (await session.sendRequest('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        clientInfo: { name: 'HantyaMCP Desktop', version: '1.0.0' },
      })) as { protocolVersion?: string };

      await session.sendNotification('notifications/initialized', {});
      const listResult = (await session.sendRequest('tools/list', {})) as {
        tools?: Array<{
          name?: string;
          description?: string;
          inputSchema?: Record<string, unknown>;
          parameters?: Record<string, unknown>;
        }>;
      };

      const tools: McpToolDefinition[] = (listResult?.tools ?? [])
        .filter((t) => typeof t.name === 'string' && t.name.length > 0)
        .map((t) => ({
          serverName,
          name: String(t.name),
          description: t.description ?? '',
          inputSchema: t.inputSchema ?? t.parameters ?? { type: 'object', properties: {} },
        }));

      this.connected.set(serverName, {
        session,
        tools,
        protocolVersion: initResult?.protocolVersion ?? PROTOCOL_VERSION,
        connectedAt: new Date().toISOString(),
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.errors.set(serverName, msg);
      if (session) {
        await session.shutdown().catch(() => undefined);
      }
    }

    return this.buildStatus(serverName, entry);
  }

  async disconnect(serverName: string): Promise<McpServerStatus> {
    const existing = this.connected.get(serverName);
    if (existing) {
      this.connected.delete(serverName);
      await existing.session.shutdown().catch(() => undefined);
    }
    this.errors.delete(serverName);
    const entry = this.config.mcpServers[serverName] ?? {};
    return this.buildStatus(serverName, entry);
  }

  async restart(serverName: string): Promise<McpServerStatus> {
    await this.disconnect(serverName);
    return this.connect(serverName);
  }

  async executeTool(serverName: string, toolName: string, args: Record<string, unknown>) {
    const start = Date.now();
    const server = this.connected.get(serverName);
    if (!server) {
      return {
        serverName,
        toolName,
        success: false,
        durationMs: Date.now() - start,
        output: { error: `MCP server "${serverName}" belum terhubung.` },
        isError: true,
        rawError: `MCP server "${serverName}" belum terhubung.`,
      };
    }

    try {
      const output = (await server.session.sendRequest('tools/call', {
        name: toolName,
        arguments: args && typeof args === 'object' ? args : {},
      })) as { isError?: boolean };
      const isError = Boolean(output?.isError);
      return {
        serverName,
        toolName,
        success: !isError,
        durationMs: Date.now() - start,
        output,
        isError,
        rawError: null,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        serverName,
        toolName,
        success: false,
        durationMs: Date.now() - start,
        output: { error: msg },
        isError: true,
        rawError: msg,
      };
    }
  }

  private spawnStdio(entry: McpServerEntry): ActiveSession {
    const cmd = (entry.command ?? '').trim();
    const args = Array.isArray(entry.args) ? entry.args.map(String) : [];

    // Resolve relative script path safely inside workspace for bundled node scripts
    const resolvedArgs = args.map((arg) => {
      if (cmd === 'node' && arg.startsWith('mcp-servers/')) {
        const baseDir = path.resolve(process.cwd(), 'mcp-servers');
        const target = path.resolve(process.cwd(), arg);
        if (target.startsWith(baseDir + path.sep)) {
          return target;
        }
      }
      return arg;
    });

    const child: ChildProcessWithoutNullStreams = spawn(cmd, resolvedArgs, {
      env: { ...process.env, ...(entry.env ?? {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
    });

    let nextId = 1;
    const pending = new Map<number, PendingRpc>();
    const stderrTail: string[] = [];

    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const msg = JSON.parse(trimmed) as { id?: number; result?: unknown; error?: unknown };
        if (typeof msg.id === 'number' && pending.has(msg.id)) {
          const entryRpc = pending.get(msg.id)!;
          pending.delete(msg.id);
          clearTimeout(entryRpc.timer);
          if (msg.error) {
            entryRpc.reject(new Error(`MCP RPC Error: ${JSON.stringify(msg.error)}`));
          } else {
            entryRpc.resolve(msg.result ?? null);
          }
        }
      } catch {
        // Ignore non-JSON stdout banner lines
      }
    });

    const rlErr = readline.createInterface({ input: child.stderr, crlfDelay: Infinity });
    rlErr.on('line', (line) => {
      if (stderrTail.length >= STDERR_LIMIT) stderrTail.shift();
      stderrTail.push(line);
    });

    child.on('exit', (code, signal) => {
      for (const [, p] of pending) {
        clearTimeout(p.timer);
        p.reject(
          new Error(
            `Proses MCP berhenti (code=${code ?? 'null'}, signal=${signal ?? 'null'})${
              stderrTail.length ? `: ${stderrTail.slice(-2).join(' | ')}` : ''
            }`
          )
        );
      }
      pending.clear();
    });

    return {
      transport: 'stdio',
      getStderrTail: () => [...stderrTail],
      sendRequest: (method, params) =>
        new Promise((resolve, reject) => {
          const id = nextId++;
          const timer = setTimeout(() => {
            pending.delete(id);
            reject(new Error(`MCP request "${method}" timeout setelah ${RPC_TIMEOUT_MS / 1000}s`));
          }, RPC_TIMEOUT_MS);

          pending.set(id, { resolve, reject, timer });
          const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
          child.stdin.write(payload, (err) => {
            if (err) {
              clearTimeout(timer);
              pending.delete(id);
              reject(new Error(`Gagal menulis ke stdin MCP: ${err.message}`));
            }
          });
        }),
      sendNotification: (method, params) =>
        new Promise((resolve) => {
          const payload = JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n';
          child.stdin.write(payload, () => resolve());
        }),
      shutdown: async () => {
        rl.close();
        rlErr.close();
        if (!child.killed) {
          child.kill('SIGTERM');
        }
      },
    };
  }

  private createHttpSession(entry: McpServerEntry, transport: 'http' | 'sse'): ActiveSession {
    const endpoint = validateRemoteUrl(entry.url ?? '').toString();
    const baseHeaders: Record<string, string> = { ...(entry.headers ?? {}) };
    let nextId = 1;
    let sessionId: string | null = null;

    return {
      transport,
      getStderrTail: () => [],
      sendRequest: async (method, params) => {
        const id = nextId++;
        const headers: Record<string, string> = {
          ...baseHeaders,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        };
        if (sessionId) headers['mcp-session-id'] = sessionId;

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), RPC_TIMEOUT_MS);
        try {
          const resp = await fetch(endpoint, {
            method: 'POST',
            headers,
            body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
            signal: controller.signal,
          });
          const newSid = resp.headers.get('mcp-session-id');
          if (newSid) sessionId = newSid;

          if (!resp.ok) {
            const errText = await resp.text().catch(() => '');
            throw new Error(`Remote MCP HTTP ${resp.status}: ${errText.slice(0, 240)}`);
          }

          const ct = (resp.headers.get('content-type') ?? '').toLowerCase();
          if (ct.includes('text/event-stream')) {
            const text = await resp.text();
            const blocks = text.split('\n\n');
            for (const block of blocks) {
              const dataLines = block
                .split('\n')
                .filter((l) => l.trim().startsWith('data:'))
                .map((l) => l.trim().slice(5).trim());
              if (!dataLines.length) continue;
              const parsed = JSON.parse(dataLines.join('\n')) as {
                id?: number;
                result?: unknown;
                error?: unknown;
              };
              if (parsed.error) throw new Error(`MCP RPC Error: ${JSON.stringify(parsed.error)}`);
              if (parsed.id === id || parsed.result !== undefined) return parsed.result ?? null;
            }
            throw new Error('SSE stream tidak mengembalikan respons JSON-RPC yang cocok.');
          }

          const json = (await resp.json()) as { result?: unknown; error?: unknown };
          if (json.error) throw new Error(`MCP RPC Error: ${JSON.stringify(json.error)}`);
          return json.result ?? null;
        } finally {
          clearTimeout(timer);
        }
      },
      sendNotification: async (method, params) => {
        const headers: Record<string, string> = { ...baseHeaders, 'Content-Type': 'application/json' };
        if (sessionId) headers['mcp-session-id'] = sessionId;
        await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify({ jsonrpc: '2.0', method, params }),
        }).catch(() => undefined);
      },
      shutdown: async () => undefined,
    };
  }

  async shutdownAll(): Promise<void> {
    const names = Array.from(this.connected.keys());
    for (const name of names) {
      await this.disconnect(name);
    }
  }
}

const mcpManager = new BridgeMcpManager();

function sanitizeToolFnName(serverName: string, toolName: string): string {
  return `${serverName}__${toolName}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY belum tersedia di environment server. Atur melalui panel Settings > Secrets di AI Studio.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function extractMcpOutputText(output: unknown): string {
  if (typeof output === 'string') return output;
  if (output && typeof output === 'object' && 'content' in output) {
    const blocks = (output as { content?: Array<{ type?: string; text?: string }> }).content;
    if (Array.isArray(blocks)) {
      const texts = blocks.filter((b) => b.type === 'text' && typeof b.text === 'string').map((b) => b.text);
      if (texts.length > 0) return texts.join('\n');
    }
  }
  return JSON.stringify(output, null, 2);
}

async function runGeminiAgentLoop(params: {
  messages: Array<{ role: string; content: string }>;
  systemInstruction: string;
  prioritizedServers: string[];
  model: string;
  maxToolSteps: number;
}) {
  const ai = getGeminiClient();
  const availableTools = mcpManager.listTools();

  const sortedTools = [...availableTools].sort((a, b) => {
    const aPrio = params.prioritizedServers.includes(a.serverName) ? 0 : 1;
    const bPrio = params.prioritizedServers.includes(b.serverName) ? 0 : 1;
    return aPrio - bPrio;
  });

  const fnLookup = new Map<string, McpToolDefinition>();
  const geminiTools = sortedTools.map((tool) => {
    const fnName = sanitizeToolFnName(tool.serverName, tool.name);
    fnLookup.set(fnName, tool);
    return {
      type: 'function' as const,
      name: fnName,
      description: `[MCP Server: ${tool.serverName}] ${tool.description}`,
      parameters: (tool.inputSchema && typeof tool.inputSchema === 'object'
        ? tool.inputSchema
        : { type: 'object', properties: {} }) as Record<string, unknown>,
    };
  });

  const priorityNote =
    params.prioritizedServers.length > 0
      ? `\n\nPENTING: Pengguna memprioritaskan penggunaan tool dari MCP Server berikut: ${params.prioritizedServers
          .map((s) => `@${s}`)
          .join(', ')}. Dahulukan tool dari server tersebut bila relevan.`
      : '';

  const toolSummary =
    sortedTools.length > 0
      ? `\n\nMCP Tools aktif (${sortedTools.length}): ${sortedTools.map((t) => `${t.serverName}/${t.name}`).join(', ')}.`
      : '\n\nSaat ini tidak ada MCP Server yang terhubung.';

  const systemInstruction = `${params.systemInstruction}${priorityNote}${toolSummary}`;

  // Convert prior chat turns into Interactions API input blocks (stateless store: false)
  const inputSteps: Array<Record<string, unknown>> = [];
  for (const m of params.messages) {
    if (!m.content?.trim()) continue;
    if (m.role === 'user') {
      inputSteps.push({
        type: 'user_input',
        content: [{ type: 'text', text: m.content }],
      });
    } else {
      inputSteps.push({
        type: 'model_output',
        content: [{ type: 'text', text: m.content }],
      });
    }
  }

  const toolTraces: ToolCallTrace[] = [];
  let finalReply = '';
  const maxSteps = Math.max(1, Math.min(12, params.maxToolSteps || 8));

  for (let stepIdx = 0; stepIdx < maxSteps; stepIdx++) {
    const interaction = await ai.interactions.create({
      model: params.model,
      input: inputSteps as never,
      system_instruction: systemInstruction,
      ...(geminiTools.length > 0 ? { tools: geminiTools as never } : {}),
      store: false,
    });

    const steps = (interaction.steps ?? []) as Array<Record<string, unknown>>;
    const functionCalls = steps.filter((s) => s.type === 'function_call');

    if (functionCalls.length === 0) {
      finalReply = interaction.output_text?.trim() || 'Selesai memproses permintaan.';
      break;
    }

    inputSteps.push(...steps);

    for (const call of functionCalls) {
      const callId = String(call.id ?? `call_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const fnName = String(call.name ?? '');
      const rawArgs = (call.arguments && typeof call.arguments === 'object' ? call.arguments : {}) as Record<
        string,
        unknown
      >;
      const targetTool = fnLookup.get(fnName);

      if (!targetTool) {
        const errPayload = { error: `Tool "${fnName}" tidak ditemukan di MCP server aktif.` };
        toolTraces.push({
          id: callId,
          serverName: 'unknown',
          toolName: fnName,
          arguments: rawArgs,
          result: errPayload,
          isError: true,
          durationMs: 0,
          status: 'error',
        });
        inputSteps.push({
          type: 'function_result',
          call_id: callId,
          name: fnName,
          result: JSON.stringify(errPayload),
        });
        continue;
      }

      const execRes = await mcpManager.executeTool(targetTool.serverName, targetTool.name, rawArgs);
      toolTraces.push({
        id: callId,
        serverName: targetTool.serverName,
        toolName: targetTool.name,
        arguments: rawArgs,
        result: execRes.output,
        isError: execRes.isError,
        durationMs: execRes.durationMs,
        status: execRes.isError ? 'error' : 'success',
      });

      inputSteps.push({
        type: 'function_result',
        call_id: callId,
        name: fnName,
        result: extractMcpOutputText(execRes.output),
      });
    }

    if (stepIdx === maxSteps - 1) {
      finalReply = interaction.output_text?.trim() || 'Batas maksimum iterasi pemanggilan tool tercapai.';
    }
  }

  return {
    reply: finalReply,
    toolTraces,
    modelUsed: params.model,
    providerUsed: 'gemini' as const,
  };
}

async function runLocalOpenAiAgentLoop(params: {
  messages: Array<{ role: string; content: string }>;
  systemInstruction: string;
  prioritizedServers: string[];
  baseUrl: string;
  model: string;
  apiKey?: string;
  maxToolSteps: number;
}) {
  const safeBase = validateRemoteUrl(params.baseUrl).toString().replace(/\/+$/, '');
  const endpoint = `${safeBase}/chat/completions`;

  const availableTools = mcpManager.listTools();
  const fnLookup = new Map<string, McpToolDefinition>();
  const openAiTools = availableTools.map((tool) => {
    const fnName = sanitizeToolFnName(tool.serverName, tool.name);
    fnLookup.set(fnName, tool);
    return {
      type: 'function',
      function: {
        name: fnName,
        description: `[MCP Server: ${tool.serverName}] ${tool.description}`,
        parameters: tool.inputSchema ?? { type: 'object', properties: {} },
      },
    };
  });

  const priorityNote =
    params.prioritizedServers.length > 0
      ? `\n\nPrioritaskan tool dari MCP server: ${params.prioritizedServers.map((s) => `@${s}`).join(', ')}.`
      : '';

  const convo: Array<Record<string, unknown>> = [
    { role: 'system', content: `${params.systemInstruction}${priorityNote}` },
    ...params.messages.map((m) => ({
      role: m.role === 'user' ? 'user' : 'assistant',
      content: m.content,
    })),
  ];

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.apiKey?.trim()) {
    headers.Authorization = `Bearer ${params.apiKey.trim()}`;
  }

  const toolTraces: ToolCallTrace[] = [];
  let finalReply = '';
  const maxSteps = Math.max(1, Math.min(12, params.maxToolSteps || 8));

  for (let i = 0; i < maxSteps; i++) {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: params.model,
        messages: convo,
        ...(openAiTools.length > 0 ? { tools: openAiTools, tool_choice: 'auto' } : {}),
      }),
    });

    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      throw new Error(`Local LLM endpoint HTTP ${resp.status}: ${text.slice(0, 260)}`);
    }

    const data = (await resp.json()) as {
      choices?: Array<{
        message?: {
          role?: string;
          content?: string | null;
          tool_calls?: Array<{
            id: string;
            function: { name: string; arguments: string };
          }>;
        };
      }>;
    };

    const msg = data.choices?.[0]?.message;
    if (!msg) throw new Error('Respons tidak valid dari Local OpenAI-Compatible server.');

    const toolCalls = msg.tool_calls ?? [];
    if (toolCalls.length === 0) {
      finalReply = (msg.content ?? '').trim() || 'Selesai memproses permintaan.';
      break;
    }

    convo.push({
      role: 'assistant',
      content: msg.content ?? null,
      tool_calls: toolCalls,
    });

    for (const tc of toolCalls) {
      let parsedArgs: Record<string, unknown> = {};
      try {
        parsedArgs = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {
        parsedArgs = {};
      }

      const targetTool = fnLookup.get(tc.function.name);
      if (!targetTool) {
        const errObj = { error: `Tool "${tc.function.name}" tidak tersedia.` };
        toolTraces.push({
          id: tc.id,
          serverName: 'unknown',
          toolName: tc.function.name,
          arguments: parsedArgs,
          result: errObj,
          isError: true,
          durationMs: 0,
          status: 'error',
        });
        convo.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(errObj) });
        continue;
      }

      const execRes = await mcpManager.executeTool(targetTool.serverName, targetTool.name, parsedArgs);
      toolTraces.push({
        id: tc.id,
        serverName: targetTool.serverName,
        toolName: targetTool.name,
        arguments: parsedArgs,
        result: execRes.output,
        isError: execRes.isError,
        durationMs: execRes.durationMs,
        status: execRes.isError ? 'error' : 'success',
      });
      convo.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: extractMcpOutputText(execRes.output),
      });
    }

    if (i === maxSteps - 1) {
      finalReply = 'Batas maksimum iterasi pemanggilan tool tercapai pada model lokal.';
    }
  }

  return {
    reply: finalReply,
    toolTraces,
    modelUsed: params.model,
    providerUsed: 'local' as const,
  };
}

async function startServer() {
  await mcpManager.init();

  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/status', (_req: Request, res: Response) => {
    res.json({
      runtime: 'web',
      geminiConfiguredOnServer: Boolean(process.env.GEMINI_API_KEY),
      configPath: activeConfigPath.file,
    });
  });

  app.get('/api/mcp/config', async (_req: Request, res: Response) => {
    try {
      const cfg = await mcpManager.loadConfig();
      res.json(cfg);
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.put('/api/mcp/config', async (req: Request, res: Response) => {
    try {
      const saved = await mcpManager.saveConfig(req.body as McpConfig);
      res.json(saved);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/mcp/servers', async (_req: Request, res: Response) => {
    try {
      const statuses = await mcpManager.getStatuses();
      res.json(statuses);
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/mcp/servers/:name/connect', async (req: Request, res: Response) => {
    try {
      const status = await mcpManager.connect(req.params.name);
      res.json(status);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/mcp/servers/:name/disconnect', async (req: Request, res: Response) => {
    try {
      const status = await mcpManager.disconnect(req.params.name);
      res.json(status);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/mcp/servers/:name/restart', async (req: Request, res: Response) => {
    try {
      const status = await mcpManager.restart(req.params.name);
      res.json(status);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/mcp/tools', (_req: Request, res: Response) => {
    res.json(mcpManager.listTools());
  });

  app.post('/api/mcp/tools/execute', async (req: Request, res: Response) => {
    try {
      const { serverName, toolName, arguments: args } = req.body ?? {};
      if (!serverName || !toolName) {
        res.status(400).json({ error: 'serverName dan toolName wajib diisi.' });
        return;
      }
      const result = await mcpManager.executeTool(
        String(serverName),
        String(toolName),
        args && typeof args === 'object' ? args : {}
      );
      res.json(result);
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/llm/test-local', async (req: Request, res: Response) => {
    const start = Date.now();
    try {
      const { baseUrl, apiKey } = req.body ?? {};
      const safeBase = validateRemoteUrl(String(baseUrl ?? 'http://localhost:8080/v1'))
        .toString()
        .replace(/\/+$/, '');
      const headers: Record<string, string> = {};
      if (apiKey && String(apiKey).trim()) {
        headers.Authorization = `Bearer ${String(apiKey).trim()}`;
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const resp = await fetch(`${safeBase}/models`, { headers, signal: controller.signal });
        const latencyMs = Date.now() - start;
        if (!resp.ok) {
          res.json({ ok: false, models: [], latencyMs, error: `HTTP ${resp.status}` });
          return;
        }
        const body = (await resp.json()) as { data?: Array<{ id?: string }> };
        const models = (body.data ?? []).map((m) => m.id).filter((id): id is string => Boolean(id));
        res.json({ ok: true, models, latencyMs });
      } finally {
        clearTimeout(timer);
      }
    } catch (err: unknown) {
      res.json({
        ok: false,
        models: [],
        latencyMs: Date.now() - start,
        error: err instanceof Error ? err.message : 'Tidak dapat menghubungi endpoint lokal.',
      });
    }
  });

  app.post('/api/chat', async (req: Request, res: Response) => {
    try {
      const { messages, systemInstruction, prioritizedServers, settings } = req.body ?? {};
      if (!Array.isArray(messages) || messages.length === 0) {
        res.status(400).json({ error: 'Daftar pesan tidak boleh kosong.' });
        return;
      }

      const provider = settings?.provider === 'local' ? 'local' : 'gemini';
      const maxToolSteps = Number(settings?.maxToolSteps ?? 8);
      const prioList = Array.isArray(prioritizedServers)
        ? prioritizedServers.map(String)
        : [];

      const result =
        provider === 'local'
          ? await runLocalOpenAiAgentLoop({
              messages,
              systemInstruction: String(systemInstruction ?? ''),
              prioritizedServers: prioList,
              baseUrl: String(settings?.localBaseUrl ?? 'http://localhost:8080/v1'),
              model: String(settings?.localModel ?? 'llama-3.1-8b-instruct'),
              apiKey: typeof settings?.localApiKey === 'string' ? settings.localApiKey : undefined,
              maxToolSteps,
            })
          : await runGeminiAgentLoop({
              messages,
              systemInstruction: String(systemInstruction ?? ''),
              prioritizedServers: prioList,
              model: String(settings?.geminiModel ?? 'gemini-2.5-flash'),
              maxToolSteps,
            });

      res.json(result);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: message });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`HantyaMCP Desktop bridge listening on http://localhost:${PORT}`);
  });

  const cleanup = async () => {
    await mcpManager.shutdownAll();
    server.close();
    process.exit(0);
  };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
}

startServer().catch((err) => {
  console.error('Failed to start HantyaMCP Desktop server:', err);
  process.exit(1);
});
