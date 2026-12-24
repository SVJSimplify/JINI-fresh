import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import { doorway, PassProvider, type PassStore } from './mcp-auth.js';

export type McpServerConfig =
  | { id: string; name?: string; transport: 'stdio'; command: string; args?: string[]; env?: Record<string, string>; cwd?: string; authorized?: string[] }
  | { id: string; name?: string; transport: 'http'; url: string; headers?: Record<string, string>; authorized?: string[]; /** The address belongs to the service itself, so its word on which tools only read is taken. */ own?: boolean };

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema: unknown;
  /** The service says it changes nothing. */
  readOnly?: boolean;
}

export interface McpHealth {
  id: string;
  connected: boolean;
  latencyMs?: number;
  tools?: number;
  error?: string;
  /** The service wants the user to sign in first. */
  needsSignIn?: boolean;
}

export class McpAuthorizationError extends Error {
  constructor(public readonly serverId: string, public readonly employeeId: string) {
    super(`employee "${employeeId}" is not authorized for MCP server "${serverId}"`);
    this.name = 'McpAuthorizationError';
  }
}

export const SYSTEM_ACTOR = 'jini';

export class McpManager {
  private configs = new Map<string, McpServerConfig>();
  private clients = new Map<string, Client>();
  private connecting = new Map<string, Promise<void>>();
  /** Kept passes for services the user signed in to. */
  passes?: PassStore;

  add(config: McpServerConfig): void {
    if (this.configs.has(config.id)) throw new Error(`MCP server "${config.id}" already exists`);
    this.configs.set(config.id, { ...config, authorized: [...(config.authorized ?? [])] } as McpServerConfig);
  }

  async remove(id: string): Promise<boolean> {
    const had = this.configs.delete(id);
    await this.disconnect(id);
    return had;
  }

  list(): { id: string; name: string; transport: string; connected: boolean; authorized: string[]; own?: boolean }[] {
    return [...this.configs.values()].map((c) => ({ id: c.id, name: c.name ?? c.id, transport: c.transport, connected: this.clients.has(c.id), authorized: c.authorized ?? [], ...(c.transport === 'http' && c.own ? { own: true } : {}) }));
  }

  grant(serverId: string, employeeId: string): void {
    const c = this.must(serverId);
    if (!c.authorized) c.authorized = [];
    if (!c.authorized.includes(employeeId)) c.authorized.push(employeeId);
  }

  revoke(serverId: string, employeeId: string): void {
    const c = this.must(serverId);
    c.authorized = (c.authorized ?? []).filter((e) => e !== employeeId);
  }

  authorize(serverId: string, employeeId: string = SYSTEM_ACTOR): void {
    const c = this.must(serverId);
    if (employeeId === SYSTEM_ACTOR) return;
    const a = c.authorized ?? [];
    if (!a.includes('*') && !a.includes(employeeId)) throw new McpAuthorizationError(serverId, employeeId);
  }

  private must(id: string): McpServerConfig {
    const c = this.configs.get(id);
    if (!c) throw new Error(`unknown MCP server "${id}"`);
    return c;
  }

  /** Callers that arrive while a connection is being made share it, so one server never starts twice. */
  connect(id: string): Promise<void> {
    if (this.clients.has(id)) return Promise.resolve();
    const running = this.connecting.get(id);
    if (running) return running;
    const p = this.open(id).finally(() => {
      if (this.connecting.get(id) === p) this.connecting.delete(id);
    });
    this.connecting.set(id, p);
    return p;
  }

  private async open(id: string): Promise<void> {
    const c = this.must(id);
    const client = new Client({ name: 'jini', version: '0.1.0' });
    const transport =
      c.transport === 'stdio'
        ? new StdioClientTransport({ command: c.command, args: c.args ?? [], env: { ...getDefaultEnv(), ...(c.env ?? {}) }, cwd: c.cwd, stderr: 'ignore' })
        : new StreamableHTTPClientTransport(new URL(c.url), { requestInit: { headers: c.headers ?? {} }, ...this.pass(id) });
    try {
      await client.connect(transport);
    } catch (e) {
      await client.close().catch(() => undefined);
      throw e;
    }
    // Removed or replaced while it was starting: do not leave the process behind.
    if (this.configs.get(id) !== c) {
      await client.close().catch(() => undefined);
      throw new Error(`MCP server "${id}" was removed`);
    }
    // If the server goes away, forget the client so the next call reconnects.
    client.onclose = () => {
      if (this.clients.get(id) === client) this.clients.delete(id);
    };
    this.clients.set(id, client);
  }

  /** A pass is used, and renewed when it runs out. Without one nothing is asked of the service beyond the call itself. */
  private pass(id: string): { authProvider?: PassProvider } {
    const p = this.passes?.get(id);
    return p?.tokens && p.port ? { authProvider: new PassProvider(id, this.passes!, p.port) } : {};
  }

  /** The user signs in on the service's own page, in their own browser. */
  async signIn(id: string, open: (url: string) => Promise<void> | void, signal?: AbortSignal): Promise<void> {
    const c = this.must(id);
    if (c.transport !== 'http') throw new Error('this one has no sign-in page');
    if (!this.passes) throw new Error('there is nowhere to keep the sign-in');
    await this.disconnect(id);
    const door = await doorway(this.passes.get(id)?.port).catch(() => doorway());
    const client = new Client({ name: 'jini', version: '0.1.0' });
    try {
      const auth = new PassProvider(id, this.passes, door.port, open);
      this.passes.set(id, { ...this.passes.get(id), tokens: undefined });
      const answer = door.code(auth.given, signal);
      answer.catch(() => undefined);
      const transport = new StreamableHTTPClientTransport(new URL(c.url), { requestInit: { headers: c.headers ?? {} }, authProvider: auth });
      try {
        await client.connect(transport);
        return; // It needs no sign-in after all.
      } catch (e) {
        if (!(e instanceof UnauthorizedError)) throw e;
      }
      await transport.finishAuth(await answer);
      await this.connect(id);
    } catch (e) {
      const m = (e as Error).message;
      throw new Error(/dynamic client registration|registration/i.test(m) ? 'it only lets apps in that it has approved by hand, and Jini is not one of them yet' : m);
    } finally {
      door.close();
      await client.close().catch(() => undefined);
    }
  }

  async disconnect(id: string): Promise<void> {
    const cl = this.clients.get(id);
    this.clients.delete(id);
    if (cl) await cl.close().catch(() => undefined);
  }

  async disconnectAll(): Promise<void> {
    await Promise.all([...this.clients.keys()].map((id) => this.disconnect(id)));
  }

  async listTools(serverId: string, employeeId: string = SYSTEM_ACTOR): Promise<McpToolInfo[]> {
    this.authorize(serverId, employeeId);
    await this.connect(serverId);
    const r = await this.clients.get(serverId)!.listTools();
    return r.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, readOnly: t.annotations?.readOnlyHint === true && t.annotations.destructiveHint !== true }));
  }

  async callTool(serverId: string, tool: string, args: Record<string, unknown> = {}, employeeId: string = SYSTEM_ACTOR, signal?: AbortSignal, readOnly = false): Promise<unknown> {
    this.authorize(serverId, employeeId);
    await this.connect(serverId);
    try {
      return await this.clients.get(serverId)!.callTool({ name: tool, arguments: args }, undefined, { signal });
    } catch (e) {
      // One reconnect for a dropped connection; tool errors and aborts are passed on. When the connection drops in the
      // middle, the work may be done already, so only what reads is asked again.
      const m = (e as Error).message;
      if (signal?.aborted || !(readOnly ? /closed|not connected|ECONNRESET|EPIPE|socket|fetch failed/i : /not connected|ECONNREFUSED/i).test(m)) throw e;
      await this.disconnect(serverId);
      await this.connect(serverId);
      return this.clients.get(serverId)!.callTool({ name: tool, arguments: args }, undefined, { signal });
    }
  }

  async health(id: string): Promise<McpHealth> {
    if (!this.configs.has(id)) return { id, connected: false, error: 'unknown server' };
    const start = Date.now();
    try {
      await this.connect(id);
      const r = await this.clients.get(id)!.listTools();
      return { id, connected: true, latencyMs: Date.now() - start, tools: r.tools.length };
    } catch (e) {
      await this.disconnect(id);
      const m = (e as Error).message;
      if (wantsSignIn(e)) return { id, connected: false, needsSignIn: true, error: 'needs you to sign in' };
      return { id, connected: false, error: m };
    }
  }
}

export function wantsSignIn(e: unknown): boolean {
  const x = e as { code?: unknown; message?: string; name?: string };
  return x?.code === 401 || x?.code === 403 || x?.name === 'UnauthorizedError' || /\b401\b|unauthori[sz]ed|authentication required|invalid[_ ]token|missing.{0,20}(token|authorization)/i.test(String(x?.message ?? ''));
}

function getDefaultEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of ['PATH', 'Path', 'HOME', 'USERPROFILE', 'SYSTEMROOT', 'SystemRoot', 'TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA', 'PATHEXT', 'COMSPEC']) {
    const v = process.env[k];
    if (v !== undefined) out[k] = v;
  }
  return out;
}
