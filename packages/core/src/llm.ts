import type { Store } from './store.js';

export interface LLMRequest {
  system: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
  json?: boolean;
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface LLMProvider {
  readonly kind: 'llm' | 'rule';
  complete(req: LLMRequest): Promise<string>;
}

export type ProviderKind = 'openai-compatible' | 'anthropic';

export interface ProviderConfig {
  kind: ProviderKind;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface MaskedProviderConfig {
  configured: boolean;
  kind?: ProviderKind;
  baseUrl?: string;
  model?: string;
  apiKey?: string;
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string>; json(): Promise<unknown> }>;

export function maskKey(k: string): string {
  if (!k) return '';
  return k.length <= 8 ? '****' : `${k.slice(0, 3)}****${k.slice(-2)}`;
}

export function maskConfig(c: ProviderConfig | undefined): MaskedProviderConfig {
  if (!c) return { configured: false };
  return { configured: true, kind: c.kind, baseUrl: c.baseUrl, model: c.model, apiKey: maskKey(c.apiKey) };
}

export function validateConfig(c: Partial<ProviderConfig>): ProviderConfig {
  if (c.kind !== 'openai-compatible' && c.kind !== 'anthropic') throw new Error('invalid provider kind');
  if (!c.baseUrl || !/^https?:\/\//i.test(c.baseUrl)) throw new Error('invalid baseUrl');
  if (!c.apiKey) throw new Error('apiKey required');
  if (!c.model) throw new Error('model required');
  return { kind: c.kind, baseUrl: c.baseUrl.replace(/\/+$/, ''), apiKey: c.apiKey, model: c.model };
}

export class ConfigurableProvider implements LLMProvider {
  readonly kind = 'llm' as const;

  constructor(
    readonly config: ProviderConfig,
    private readonly fetchImpl: FetchLike = (url, init) => fetch(url, init) as ReturnType<FetchLike>
  ) {}

  async complete(req: LLMRequest): Promise<string> {
    const c = this.config;
    const maxTokens = req.maxTokens ?? 2048;
    let url: string;
    let headers: Record<string, string>;
    let body: unknown;
    if (c.kind === 'anthropic') {
      url = `${c.baseUrl}/messages`;
      headers = { 'content-type': 'application/json', 'x-api-key': c.apiKey, 'anthropic-version': '2023-06-01' };
      body = { model: c.model, max_tokens: maxTokens, system: req.system, messages: req.messages };
    } else {
      url = `${c.baseUrl}/chat/completions`;
      headers = { 'content-type': 'application/json', authorization: `Bearer ${c.apiKey}` };
      body = {
        model: c.model,
        max_tokens: maxTokens,
        messages: [{ role: 'system', content: req.system }, ...req.messages],
        ...(req.json ? { response_format: { type: 'json_object' } } : {})
      };
    }
    const res = await this.fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body), signal: req.signal });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      throw new Error(`LLM request failed ${res.status}: ${t.slice(0, 300).split(c.apiKey).join('***')}`);
    }
    const data = (await res.json()) as Record<string, unknown>;
    if (c.kind === 'anthropic') {
      const parts = (data.content as { type: string; text?: string }[] | undefined) ?? [];
      const text = parts.filter((p) => p.type === 'text').map((p) => p.text ?? '').join('');
      if (!text) throw new Error('empty LLM response');
      return text;
    }
    const choices = data.choices as { message?: { content?: string } }[] | undefined;
    const text = choices?.[0]?.message?.content;
    if (!text) throw new Error('empty LLM response');
    return text;
  }
}

export class RuleProvider implements LLMProvider {
  readonly kind = 'rule' as const;

  async complete(req: LLMRequest): Promise<string> {
    const last = [...req.messages].reverse().find((m) => m.role === 'user');
    return last?.content ?? '';
  }
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): ProviderConfig | undefined {
  const apiKey = env.JINI_LLM_API_KEY;
  const model = env.JINI_LLM_MODEL;
  if (!apiKey || !model) return undefined;
  const kind = (env.JINI_LLM_KIND as ProviderKind | undefined) ?? 'openai-compatible';
  const baseUrl = env.JINI_LLM_BASE_URL ?? (kind === 'anthropic' ? 'https://api.anthropic.com/v1' : 'https://api.openai.com/v1');
  try {
    return validateConfig({ kind, baseUrl, apiKey, model });
  } catch {
    return undefined;
  }
}

const SETTING = 'llm.provider';

export function loadProviderConfig(store: Store, env: NodeJS.ProcessEnv = process.env): ProviderConfig | undefined {
  return store.getSetting<ProviderConfig>(SETTING) ?? configFromEnv(env);
}

export function saveProviderConfig(store: Store, c: Partial<ProviderConfig>): ProviderConfig {
  const v = validateConfig(c);
  store.setSetting(SETTING, v);
  return v;
}

export function createProvider(store: Store, env: NodeJS.ProcessEnv = process.env, fetchImpl?: FetchLike): LLMProvider {
  const c = loadProviderConfig(store, env);
  return c ? new ConfigurableProvider(c, fetchImpl) : new RuleProvider();
}
