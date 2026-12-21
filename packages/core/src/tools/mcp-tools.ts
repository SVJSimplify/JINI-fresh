import { z } from 'zod/v4';
import type { McpManager } from '../mcp.js';
import { FREEFALL_AUTOMATIC, FREEFALL_HIDDEN, FREEFALL_ID } from '../freefall.js';
import { ok, type ToolDef } from './types.js';

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

/** Turn every tool of every connected MCP server into a registry tool named mcp_<server>_<tool>. */
export async function mcpToolDefs(mcp: Pick<McpManager, 'list' | 'listTools' | 'callTool'>): Promise<ToolDef[]> {
  const out: ToolDef[] = [];
  for (const server of mcp.list().filter((s) => s.connected)) {
    let tools: Awaited<ReturnType<McpManager['listTools']>>;
    try {
      tools = await mcp.listTools(server.id);
    } catch {
      continue;
    }
    for (const t of tools) {
      if (server.id === FREEFALL_ID && FREEFALL_HIDDEN.has(t.name)) continue;
      const srv = slug(server.name || server.id);
      const tool = slug(t.name);
      const name = `mcp_${srv}_${tool.startsWith(`${srv}_`) ? tool.slice(srv.length + 1) : tool}`.slice(0, 64);
      const schema = (t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : { type: 'object', properties: {} }) as Record<string, unknown>;
      out.push({
        name,
        summary: (t.description ?? `${t.name} from ${server.name}`).split('\n')[0]!.slice(0, 200),
        doc: `${t.description ?? ''}\nProvided by the MCP server "${server.name}". Arguments follow that server's schema.`.trim(),
        args: z.record(z.string(), z.unknown()),
        jsonSchema: schema,
        examples: [],
        risk: server.id === FREEFALL_ID && FREEFALL_AUTOMATIC.has(t.name) ? 'automatic' : 'controlled',
        async run(args, ctx) {
          const r = await mcp.callTool(server.id, t.name, args as Record<string, unknown>, undefined, ctx.signal);
          const isError = typeof r === 'object' && r !== null && (r as { isError?: boolean }).isError === true;
          if (isError) throw new Error(`MCP tool ${t.name} reported an error: ${JSON.stringify((r as { content?: unknown }).content).slice(0, 500)}`);
          return ok(`Ran ${t.name} on ${server.name}.`, r);
        }
      });
    }
  }
  return out;
}
