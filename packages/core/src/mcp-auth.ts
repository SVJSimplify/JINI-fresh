import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';

/**
 * Signing in to an online service the way apps do: the service's own page opens in the person's browser, they
 * agree there, and the service hands Jini a pass for that one service. Jini never sees a password. The answer
 * comes back to an address that only exists on this PC, and only while somebody is signing in.
 */
export interface Pass {
  client?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
  port?: number;
}

export interface PassStore {
  get(id: string): Pass | undefined;
  set(id: string, p: Pass | undefined): void;
}

const WAIT_MS = 5 * 60000;

export class NeedsSignIn extends Error {
  constructor() {
    super('needs you to sign in');
    this.name = 'UnauthorizedError';
  }
}

/** What the library asks for and keeps. Without `open` it only uses and renews what is there, and never opens a page. */
export class PassProvider implements OAuthClientProvider {
  private verifier = '';
  readonly given = randomBytes(24).toString('base64url');

  constructor(
    private readonly id: string,
    private readonly store: PassStore,
    private readonly port: number,
    private readonly open?: (url: string) => Promise<void> | void
  ) {}

  private save(p: Partial<Pass>): void {
    this.store.set(this.id, { ...this.store.get(this.id), ...p });
  }
  get redirectUrl(): string {
    return `http://127.0.0.1:${this.port}/signed-in`;
  }
  get clientMetadata(): OAuthClientMetadata {
    return { client_name: 'Jini', redirect_uris: [this.redirectUrl], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' };
  }
  state(): string {
    return this.given;
  }
  clientInformation(): OAuthClientInformationMixed | undefined {
    const p = this.store.get(this.id);
    // It was made for one address on this PC. With another one it is of no use.
    return p?.port === this.port ? p.client : undefined;
  }
  saveClientInformation(client: OAuthClientInformationMixed): void {
    this.save({ client, port: this.port });
  }
  tokens(): OAuthTokens | undefined {
    return this.store.get(this.id)?.tokens;
  }
  saveTokens(tokens: OAuthTokens): void {
    this.save({ tokens });
  }
  redirectToAuthorization(url: URL): void | Promise<void> {
    if (!this.open) throw new NeedsSignIn();
    // The address comes from the service. Only a real web page may be opened with it.
    if (url.protocol !== 'https:' && !/^(127\.0\.0\.1|localhost)$/.test(url.hostname)) throw new Error('the service sent an address for signing in that is not safe to open');
    return this.open(url.toString());
  }
  saveCodeVerifier(v: string): void {
    this.verifier = v;
  }
  codeVerifier(): string {
    return this.verifier;
  }
  invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery'): void {
    if (scope === 'all') this.store.set(this.id, undefined);
    else if (scope === 'client') this.save({ client: undefined });
    else if (scope === 'tokens') this.save({ tokens: undefined });
  }
}

const PAGE = (title: string, text: string) => `<!doctype html><meta charset="utf-8"><title>Jini</title><body style="background:#0c0d0d;color:#ecefec;font:16px system-ui;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><h1 style="font-size:22px">${title}</h1><p style="color:#9aa39d">${text}</p></div>`;

/** Waits on this PC for the service to send the person back. */
export async function doorway(port = 0): Promise<{ port: number; code(state: string, signal?: AbortSignal): Promise<string>; close(): void }> {
  let take: ((q: URLSearchParams) => string | undefined) | undefined;
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://127.0.0.1');
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    if (req.method !== 'GET' || u.pathname !== '/signed-in' || !take) return void res.writeHead(404).end();
    const bad = take(u.searchParams);
    res.writeHead(bad ? 400 : 200).end(bad ? PAGE("That didn't work", bad) : PAGE('You are signed in', 'You can close this and go back to Jini.'));
  });
  await new Promise<void>((yes, no) => {
    server.once('error', no);
    server.listen(port, '127.0.0.1', yes);
  });
  return {
    port: (server.address() as { port: number }).port,
    close: () => server.close(),
    code: (state, signal) =>
      new Promise((yes, no) => {
        const end = (f: () => void) => (clearTimeout(t), signal?.removeEventListener('abort', stop), (take = undefined), f());
        const stop = () => end(() => no(new Error('cancelled')));
        const t = setTimeout(() => end(() => no(new Error('nobody signed in within five minutes'))), WAIT_MS);
        signal?.addEventListener('abort', stop, { once: true });
        take = (q) => {
          // Another page on this PC could knock here too. Only the answer to this very question counts.
          if (q.get('state') !== state) return 'This answer does not belong to a sign-in that Jini started.';
          const code = q.get('code');
          if (code) return void end(() => yes(code));
          end(() => no(new Error(q.get('error') === 'access_denied' ? 'you did not agree on the page' : `the service said ${String(q.get('error') ?? 'no').slice(0, 80)}`)));
          return 'You can close this and try again in Jini.';
        };
      })
  };
}
