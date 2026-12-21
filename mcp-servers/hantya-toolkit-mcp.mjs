#!/usr/bin/env node
/**
 * Hantya Toolkit — Real standalone MCP Server (JSON-RPC 2.0 over stdio).
 * Implements initialize, notifications/initialized, ping, tools/list, and tools/call.
 * Compatible with HantyaMCP Desktop (Tauri v2 Rust & Web Preview), Claude Desktop, and Cline.
 */
import os from 'node:os';
import readline from 'node:readline';

const PROTOCOL_VERSION = '2024-11-05';
const SERVER_INFO = {
  name: 'hantya-toolkit-mcp',
  version: '1.0.0',
};

const TOOLS = [
  {
    name: 'get_host_runtime_info',
    description:
      'Retrieve real host runtime metadata including OS platform, CPU architecture, Node.js version, core count, memory usage, and current UTC/local timestamp.',
    inputSchema: {
      type: 'object',
      properties: {
        includeEnvSummary: {
          type: 'boolean',
          description: 'When true, returns safe non-secret runtime environment flags (LANG, TZ, SHELL).',
        },
      },
      required: [],
    },
  },
  {
    name: 'calculate_erp_margin',
    description:
      'Perform deterministic ERP & accounting calculations: gross profit, gross margin %, net margin %, PPN tax amount, and break-even units.',
    inputSchema: {
      type: 'object',
      properties: {
        revenue: {
          type: 'number',
          description: 'Total revenue / penjualan bersih in currency units.',
        },
        cogs: {
          type: 'number',
          description: 'Cost of Goods Sold / Harga Pokok Penjualan (HPP).',
        },
        operatingExpenses: {
          type: 'number',
          description: 'Total operating expenses / biaya operasional (default 0).',
        },
        taxRatePercent: {
          type: 'number',
          description: 'Applicable VAT/PPN rate percentage, e.g. 11 or 12 (default 11).',
        },
        unitPrice: {
          type: 'number',
          description: 'Optional selling price per unit for break-even calculation.',
        },
        unitVariableCost: {
          type: 'number',
          description: 'Optional variable cost per unit for break-even calculation.',
        },
        currency: {
          type: 'string',
          description: 'Currency label such as IDR or USD (default IDR).',
        },
      },
      required: ['revenue', 'cogs'],
    },
  },
  {
    name: 'audit_ads_metrics',
    description:
      'Compute and audit paid advertising campaign efficiency: CTR, CPC, CPM, CVR, CPA, ROAS, and diagnostic flags for budget optimization.',
    inputSchema: {
      type: 'object',
      properties: {
        campaignName: {
          type: 'string',
          description: 'Name of the campaign being audited.',
        },
        spend: {
          type: 'number',
          description: 'Total ad spend.',
        },
        impressions: {
          type: 'number',
          description: 'Total impressions delivered.',
        },
        clicks: {
          type: 'number',
          description: 'Total link/ad clicks.',
        },
        conversions: {
          type: 'number',
          description: 'Total conversions / purchases / leads.',
        },
        conversionValue: {
          type: 'number',
          description: 'Total revenue attributed to conversions.',
        },
        targetRoas: {
          type: 'number',
          description: 'Optional target ROAS benchmark (default 3.0).',
        },
      },
      required: ['spend', 'impressions', 'clicks', 'conversions', 'conversionValue'],
    },
  },
  {
    name: 'validate_mcp_config_json',
    description:
      'Validate a Claude Desktop / Cline / HantyaMCP mcpServers JSON configuration string and report structural warnings or errors.',
    inputSchema: {
      type: 'object',
      properties: {
        jsonText: {
          type: 'string',
          description: 'Raw JSON configuration text to validate.',
        },
      },
      required: ['jsonText'],
    },
  },
  {
    name: 'inspect_json_schema',
    description:
      'Analyze any JSON payload string and output a concise structural summary (keys, value types, array lengths, nesting depth).',
    inputSchema: {
      type: 'object',
      properties: {
        jsonPayload: {
          type: 'string',
          description: 'Raw JSON string to inspect.',
        },
      },
      required: ['jsonPayload'],
    },
  },
];

function formatTextResult(data, isError = false) {
  return {
    content: [
      {
        type: 'text',
        text: typeof data === 'string' ? data : JSON.stringify(data, null, 2),
      },
    ],
    isError,
  };
}

function summarizeStructure(value, depth = 0) {
  if (depth > 4) return 'nested(...)';
  if (value === null) return 'null';
  if (Array.isArray(value)) {
    return {
      type: 'array',
      length: value.length,
      sampleItem: value.length > 0 ? summarizeStructure(value[0], depth + 1) : 'empty',
    };
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = summarizeStructure(v, depth + 1);
    }
    return { type: 'object', keys: Object.keys(value).length, fields: out };
  }
  return typeof value;
}

function runTool(name, args = {}) {
  switch (name) {
    case 'get_host_runtime_info': {
      const totalMemMB = Math.round(os.totalmem() / 1024 / 1024);
      const freeMemMB = Math.round(os.freemem() / 1024 / 1024);
      const result = {
        timestamp: new Date().toISOString(),
        platform: os.platform(),
        architecture: os.arch(),
        nodeVersion: process.version,
        cpuCount: os.cpus().length,
        memory: {
          totalMB: totalMemMB,
          freeMB: freeMemMB,
          usedPercent: Number((((totalMemMB - freeMemMB) / totalMemMB) * 100).toFixed(1)),
        },
        uptimeSeconds: Math.round(os.uptime()),
      };
      if (args.includeEnvSummary) {
        result.safeEnv = {
          LANG: process.env.LANG || 'unset',
          TZ: process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone,
          NODE_ENV: process.env.NODE_ENV || 'development',
        };
      }
      return formatTextResult(result);
    }

    case 'calculate_erp_margin': {
      const revenue = Number(args.revenue);
      const cogs = Number(args.cogs);
      const opex = Number(args.operatingExpenses ?? 0);
      const taxRate = Number(args.taxRatePercent ?? 11);
      const currency = typeof args.currency === 'string' && args.currency.trim() ? args.currency.trim() : 'IDR';

      if (!Number.isFinite(revenue) || !Number.isFinite(cogs) || !Number.isFinite(opex)) {
        return formatTextResult({ error: 'revenue, cogs, and operatingExpenses must be valid numbers' }, true);
      }

      const grossProfit = revenue - cogs;
      const netOperatingProfit = grossProfit - opex;
      const grossMarginPct = revenue !== 0 ? (grossProfit / revenue) * 100 : 0;
      const netMarginPct = revenue !== 0 ? (netOperatingProfit / revenue) * 100 : 0;
      const cogsRatioPct = revenue !== 0 ? (cogs / revenue) * 100 : 0;
      const vatAmount = revenue * (taxRate / 100);

      let breakEvenUnits = null;
      if (
        typeof args.unitPrice === 'number' &&
        typeof args.unitVariableCost === 'number' &&
        args.unitPrice > args.unitVariableCost &&
        opex > 0
      ) {
        breakEvenUnits = Math.ceil(opex / (args.unitPrice - args.unitVariableCost));
      }

      return formatTextResult({
        currency,
        revenue: Number(revenue.toFixed(2)),
        cogs: Number(cogs.toFixed(2)),
        operatingExpenses: Number(opex.toFixed(2)),
        grossProfit: Number(grossProfit.toFixed(2)),
        netOperatingProfit: Number(netOperatingProfit.toFixed(2)),
        grossMarginPercent: Number(grossMarginPct.toFixed(2)),
        netMarginPercent: Number(netMarginPct.toFixed(2)),
        cogsRatioPercent: Number(cogsRatioPct.toFixed(2)),
        ppnTaxRatePercent: taxRate,
        estimatedPpnAmount: Number(vatAmount.toFixed(2)),
        revenueIncludingPpn: Number((revenue + vatAmount).toFixed(2)),
        breakEvenUnits,
        healthFlag:
          netMarginPct >= 15
            ? 'strong_margin'
            : netMarginPct >= 5
              ? 'healthy_moderate'
              : netMarginPct >= 0
                ? 'thin_margin'
                : 'operating_loss',
      });
    }

    case 'audit_ads_metrics': {
      const spend = Number(args.spend);
      const impressions = Number(args.impressions);
      const clicks = Number(args.clicks);
      const conversions = Number(args.conversions);
      const conversionValue = Number(args.conversionValue);
      const targetRoas = Number(args.targetRoas ?? 3.0);
      const campaignName = args.campaignName || 'Unnamed Campaign';

      if (
        [spend, impressions, clicks, conversions, conversionValue].some((n) => !Number.isFinite(n) || n < 0)
      ) {
        return formatTextResult({ error: 'All numeric ad metrics must be finite non-negative numbers' }, true);
      }

      const ctr = impressions > 0 ? (clicks / impressions) * 100 : 0;
      const cpc = clicks > 0 ? spend / clicks : 0;
      const cpm = impressions > 0 ? (spend / impressions) * 1000 : 0;
      const cvr = clicks > 0 ? (conversions / clicks) * 100 : 0;
      const cpa = conversions > 0 ? spend / conversions : 0;
      const roas = spend > 0 ? conversionValue / spend : 0;
      const profitAfterAdSpend = conversionValue - spend;

      const findings = [];
      if (ctr < 1.0) findings.push('CTR di bawah 1.0%: evaluasi relevansi kreatif iklan & kata kunci.');
      if (cvr < 1.5 && clicks >= 50) findings.push('CVR di bawah 1.5%: audit kecepatan & pesan landing page.');
      if (roas < targetRoas) {
        findings.push(`ROAS (${roas.toFixed(2)}x) di bawah target (${targetRoas.toFixed(2)}x).`);
      } else {
        findings.push(`ROAS (${roas.toFixed(2)}x) memenuhi atau melampaui target (${targetRoas.toFixed(2)}x).`);
      }

      return formatTextResult({
        campaignName,
        metrics: {
          spend: Number(spend.toFixed(2)),
          impressions,
          clicks,
          conversions,
          conversionValue: Number(conversionValue.toFixed(2)),
          ctrPercent: Number(ctr.toFixed(2)),
          cpc: Number(cpc.toFixed(2)),
          cpm: Number(cpm.toFixed(2)),
          cvrPercent: Number(cvr.toFixed(2)),
          cpa: Number(cpa.toFixed(2)),
          roas: Number(roas.toFixed(2)),
          targetRoas: Number(targetRoas.toFixed(2)),
          netReturnAfterAdSpend: Number(profitAfterAdSpend.toFixed(2)),
        },
        findings,
      });
    }

    case 'validate_mcp_config_json': {
      const raw = typeof args.jsonText === 'string' ? args.jsonText : '';
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (err) {
        return formatTextResult({ valid: false, errors: [`JSON syntax error: ${err.message}`] }, true);
      }

      const errors = [];
      const warnings = [];
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        errors.push('Root JSON value must be an object.');
      } else if (!parsed.mcpServers || typeof parsed.mcpServers !== 'object' || Array.isArray(parsed.mcpServers)) {
        errors.push('Missing required object property "mcpServers".');
      } else {
        for (const [serverName, entry] of Object.entries(parsed.mcpServers)) {
          if (!/^[a-zA-Z0-9._-]{1,64}$/.test(serverName)) {
            errors.push(`Invalid server name "${serverName}". Use alphanumeric, '-', '_', or '.'.`);
          }
          if (!entry || typeof entry !== 'object') {
            errors.push(`Server "${serverName}" entry must be an object.`);
            continue;
          }
          const hasCmd = typeof entry.command === 'string' && entry.command.trim().length > 0;
          const hasUrl = typeof entry.url === 'string' && /^https?:\/\//i.test(entry.url);
          if (!hasCmd && !hasUrl) {
            errors.push(`Server "${serverName}" requires either "command" (stdio) or http/https "url".`);
          }
          if (entry.args !== undefined && !Array.isArray(entry.args)) {
            errors.push(`Server "${serverName}" property "args" must be an array of strings.`);
          }
          if (entry.env !== undefined && (typeof entry.env !== 'object' || Array.isArray(entry.env))) {
            errors.push(`Server "${serverName}" property "env" must be a key-value object.`);
          }
          if (hasCmd && !['node', 'npx', 'python', 'python3', 'uv', 'uvx'].includes(entry.command)) {
            warnings.push(`Server "${serverName}" uses custom command "${entry.command}". Verify it is in your OS PATH.`);
          }
        }
      }

      return formatTextResult({
        valid: errors.length === 0,
        serverCount: parsed?.mcpServers ? Object.keys(parsed.mcpServers).length : 0,
        errors,
        warnings,
      });
    }

    case 'inspect_json_schema': {
      const raw = typeof args.jsonPayload === 'string' ? args.jsonPayload : '';
      try {
        const parsed = JSON.parse(raw);
        return formatTextResult({
          valid: true,
          summary: summarizeStructure(parsed),
        });
      } catch (err) {
        return formatTextResult({ valid: false, error: `Invalid JSON: ${err.message}` }, true);
      }
    }

    default:
      return formatTextResult({ error: `Unknown tool: ${name}` }, true);
  }
}

function sendResponse(id, result) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
}

function sendError(id, code, message) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })}\n`);
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch (err) {
    process.stderr.write(`Invalid JSON-RPC input: ${err.message}\n`);
    return;
  }

  const { id, method, params } = msg;

  // Notifications have no id
  if (id === undefined || id === null) {
    return;
  }

  if (method === 'initialize') {
    sendResponse(id, {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {
        tools: { listChanged: false },
      },
      serverInfo: SERVER_INFO,
    });
    return;
  }

  if (method === 'ping') {
    sendResponse(id, {});
    return;
  }

  if (method === 'tools/list') {
    sendResponse(id, { tools: TOOLS });
    return;
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const toolArgs = params?.arguments ?? {};
    if (typeof toolName !== 'string' || !toolName) {
      sendError(id, -32602, 'Missing tool name');
      return;
    }
    const result = runTool(toolName, toolArgs);
    sendResponse(id, result);
    return;
  }

  sendError(id, -32601, `Method not found: ${method}`);
});
