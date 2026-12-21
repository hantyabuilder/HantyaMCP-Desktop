import { useState } from 'react';
import { AlertCircle, Check, CheckCircle2, ChevronDown, ChevronRight, Copy, Loader2, Wrench } from 'lucide-react';
import type { ToolCallTrace } from '../types/mcp';

interface ToolCallCardProps {
  trace: ToolCallTrace;
}

function formatJson(value: unknown): string {
  if (typeof value === 'string') {
    try {
      return JSON.stringify(JSON.parse(value), null, 2);
    } catch {
      return value;
    }
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function ToolCallCard({ trace }: ToolCallCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [copiedSection, setCopiedSection] = useState<'args' | 'res' | null>(null);

  const copyText = (section: 'args' | 'res', text: string) => {
    navigator.clipboard.writeText(text).catch(() => undefined);
    setCopiedSection(section);
    setTimeout(() => setCopiedSection(null), 1500);
  };

  const argsJson = formatJson(trace.arguments);
  const resultJson = formatJson(trace.result);

  return (
    <div className="rounded-lg border border-[#232A38] bg-[#121722] overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-[#171D2B] transition-colors cursor-pointer"
        aria-expanded={expanded}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {expanded ? (
            <ChevronDown className="w-4 h-4 text-[#68738A] shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-[#68738A] shrink-0" />
          )}
          <Wrench className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
          <span className="font-mono text-[12.5px] text-[#94A0B8] truncate">
            {trace.serverName}
          </span>
          <span className="text-[#4B5568]" aria-hidden="true">
            /
          </span>
          <span className="font-mono text-[12.5px] font-medium text-[#E6EAF2] truncate">
            {trace.toolName}
          </span>
        </div>

        <div className="flex items-center gap-2.5 text-[11.5px] shrink-0">
          {typeof trace.durationMs === 'number' && (
            <span className="font-mono tabular-nums text-[#68738A]">{trace.durationMs} ms</span>
          )}
          {trace.status === 'running' && (
            <span className="inline-flex items-center gap-1 text-[#FBBF24] whitespace-nowrap">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Menjalankan
            </span>
          )}
          {trace.status === 'success' && (
            <span className="inline-flex items-center gap-1 text-[#4ADE80] whitespace-nowrap">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Berhasil
            </span>
          )}
          {trace.status === 'error' && (
            <span className="inline-flex items-center gap-1 text-[#F87171] whitespace-nowrap">
              <AlertCircle className="w-3.5 h-3.5" />
              Error
            </span>
          )}
        </div>
      </button>

      {expanded && (
        <div className="border-t border-[#232A38] bg-[#0D1117] divide-y divide-[#1E2534]">
          <div className="p-3">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11.5px] font-medium text-[#94A0B8]">Argumen JSON</span>
              <button
                type="button"
                onClick={() => copyText('args', argsJson)}
                className="flex items-center gap-1 text-[11px] text-[#7D89A1] hover:text-[#E6EAF2] transition-colors cursor-pointer"
              >
                {copiedSection === 'args' ? (
                  <Check className="w-3 h-3 text-[#4ADE80]" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>{copiedSection === 'args' ? 'Disalin' : 'Salin'}</span>
              </button>
            </div>
            <pre className="font-mono text-[12px] leading-relaxed text-[#C7D2E5] overflow-x-auto max-h-48">
              <code>{argsJson}</code>
            </pre>
          </div>

          <div className="p-3">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11.5px] font-medium text-[#94A0B8]">Respons MCP Server</span>
              <button
                type="button"
                onClick={() => copyText('res', resultJson)}
                className="flex items-center gap-1 text-[11px] text-[#7D89A1] hover:text-[#E6EAF2] transition-colors cursor-pointer"
              >
                {copiedSection === 'res' ? (
                  <Check className="w-3 h-3 text-[#4ADE80]" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>{copiedSection === 'res' ? 'Disalin' : 'Salin'}</span>
              </button>
            </div>
            <pre
              className={`font-mono text-[12px] leading-relaxed overflow-x-auto max-h-64 ${
                trace.isError ? 'text-[#FCA5A5]' : 'text-[#A7F3D0]'
              }`}
            >
              <code>{resultJson}</code>
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
