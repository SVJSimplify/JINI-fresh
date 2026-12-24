import { z } from 'zod/v4';
import type { McpManager } from '../mcp.js';
import { ok, type ToolDef } from './types.js';

export function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

/** One service that hangs must not hold up every answer. */
function inTime<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: NodeJS.Timeout | undefined;
  return Promise.race([p, new Promise<never>((_, no) => (t = setTimeout(() => no(new Error('no answer in time')), ms)))]).finally(() => clearTimeout(t));
}

/** Turn every tool of every connected MCP server into a registry tool named mcp_<server>_<tool>. */
export async function mcpToolDefs(mcp: Pick<McpManager, 'list' | 'listTools' | 'callTool'>): Promise<ToolDef[]> {
  const out: ToolDef[] = [];
  for (const server of mcp.list().filter((s) => s.connected)) {
    let tools: Awaited<ReturnType<McpManager['listTools']>>;
    try {
      tools = await inTime(mcp.listTools(server.id), 10000);
    } catch {
      continue;
    }
    for (const t of tools) {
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
        // Reading in a service the user signed in to goes ahead, like reading anywhere else. Everything else asks.
        risk: server.own && t.readOnly ? 'automatic' : 'controlled',
        async run(args, ctx) {
          const r = await mcp.callTool(server.id, t.name, args as Record<string, unknown>, undefined, ctx.signal, t.readOnly === true);
          const isError = typeof r === 'object' && r !== null && (r as { isError?: boolean }).isError === true;
          if (isError) throw new Error(`MCP tool ${t.name} reported an error: ${JSON.stringify((r as { content?: unknown }).content).slice(0, 500)}`);
          return ok(`Ran ${t.name} on ${server.name}.`, r);
        }
      });
    }
  }
  return out;
}
