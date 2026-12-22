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

const defaultFetch: FetchLike = (url, init) => fetch(url, { ...init, body: init.body === '' ? undefined : init.body }) as ReturnType<FetchLike>;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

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

function tryParse(s: string): Record<string, unknown> | undefined {
  try {
    const v: unknown = JSON.parse(s);
    return isRecord(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

export function firstJsonObject(s: string): Record<string, unknown> | undefined {
  for (let start = s.indexOf('{'); start !== -1; start = s.indexOf('{', start + 1)) {
    let depth = 0;
    let inStr = false;
    for (let i = start; i < s.length; i++) {
      const ch = s.charAt(i);
      if (inStr) {
        if (ch === '\\') i++;
        else if (ch === '"') inStr = false;
      } else if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          const o = tryParse(s.slice(start, i + 1));
          if (o) return o;
          break;
        }
      }
    }
  }
  return undefined;
}

export function parseSse(s: string): Record<string, unknown> | undefined {
  const events = s
    .split(/\r?\n/)
    .filter((l) => l.startsWith('data:'))
    .map((l) => l.slice(5).trim())
    .filter((d) => d !== '' && d !== '[DONE]');
  let text = '';
  for (const d of events) {
    const o = tryParse(d);
    if (!o) continue;
    const choice = Array.isArray(o.choices) ? o.choices[0] : undefined;
    if (isRecord(choice) && isRecord(choice.message)) return o;
    const dc = isRecord(choice) && isRecord(choice.delta) ? choice.delta.content : undefined;
    const da = isRecord(o.delta) ? o.delta.text : undefined;
    if (typeof dc === 'string') text += dc;
    else if (typeof da === 'string') text += da;
  }
  return text ? { choices: [{ message: { content: text } }], content: [{ type: 'text', text }] } : undefined;
}

export function parseLLMBody(raw: string, status: number, secret: string): Record<string, unknown> {
  const t = raw.trim();
  const parsed = tryParse(t) ?? parseSse(t) ?? firstJsonObject(t);
  if (!parsed) {
    const head = t.slice(0, 200).split(secret).join('***');
    throw new Error(`LLM returned no JSON (status ${status}): ${head}`);
  }
  return parsed;
}

export class ConfigurableProvider implements LLMProvider {
  readonly kind = 'llm' as const;

  constructor(
    readonly config: ProviderConfig,
    private readonly fetchImpl: FetchLike = defaultFetch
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
      body = { model: c.model, max_tokens: maxTokens, system: req.system, messages: req.messages, stream: false };
    } else {
      url = `${c.baseUrl}/chat/completions`;
      headers = { 'content-type': 'application/json', authorization: `Bearer ${c.apiKey}` };
      body = {
        model: c.model,
        max_tokens: maxTokens,
        stream: false,
        messages: [{ role: 'system', content: req.system }, ...req.messages],
        ...(req.json ? { response_format: { type: 'json_object' } } : {})
      };
    }
    const res = await this.fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body), signal: req.signal });
    const raw = await res.text().catch(() => '');
    if (!res.ok) {
      throw new Error(`LLM request failed ${res.status}: ${raw.slice(0, 300).split(c.apiKey).join('***')}`);
    }
    const data = parseLLMBody(raw, res.status, c.apiKey);
    if (c.kind === 'anthropic') {
      const parts = Array.isArray(data.content) ? data.content : [];
      const text = parts.map((p) => (isRecord(p) && p.type === 'text' && typeof p.text === 'string' ? p.text : '')).join('');
      if (!text) throw new Error('empty LLM response');
      return text;
    }
    const choice = Array.isArray(data.choices) ? data.choices[0] : undefined;
    const msg = isRecord(choice) && isRecord(choice.message) ? choice.message.content : undefined;
    if (typeof msg !== 'string' || !msg) throw new Error('empty LLM response');
    return msg;
  }
}

/** Context sizes some services list with their models. Learned when the list is read, so long chats fit the model in use. */
export const contextSizes = new Map<string, number>();

export async function listModels(input: { kind: ProviderKind; baseUrl: string; apiKey: string }, fetchImpl: FetchLike = defaultFetch): Promise<string[]> {
  if (!input.baseUrl || !/^https?:\/\//i.test(input.baseUrl)) throw new Error('invalid baseUrl');
  if (!input.apiKey) throw new Error('apiKey required');
  const base = input.baseUrl.replace(/\/+$/, '');
  const headers: Record<string, string> =
    input.kind === 'anthropic'
      ? { 'x-api-key': input.apiKey, 'anthropic-version': '2023-06-01' }
      : { authorization: `Bearer ${input.apiKey}` };
  const res = await fetchImpl(`${base}/models`, { method: 'GET', headers, body: '' });
  const raw = await res.text().catch(() => '');
  if (!res.ok) throw new Error(`model list failed ${res.status}: ${raw.slice(0, 200).split(input.apiKey).join('***')}`);
  const data = parseLLMBody(raw, res.status, input.apiKey);
  if (!Array.isArray(data.data)) throw new Error('model list has no data');
  const ids: string[] = [];
  for (const m of data.data as unknown[]) {
    if (!isRecord(m) || typeof m.id !== 'string' || !m.id) continue;
    ids.push(m.id);
    const size = m.context_length ?? m.context_window ?? m.max_context_length;
    if (typeof size === 'number' && size > 0) contextSizes.set(m.id, size);
  }
  return [...new Set(ids)].sort();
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

export function kindSetting(kind: ProviderKind): string {
  return `provider.${kind}`;
}

export function getKindConfig(store: Store, kind: ProviderKind): Partial<ProviderConfig> | undefined {
  const v = store.getSetting<Partial<ProviderConfig>>(kindSetting(kind));
  return v ?? undefined;
}

export function loadProviderConfig(store: Store, env: NodeJS.ProcessEnv = process.env): ProviderConfig | undefined {
  return store.getSetting<ProviderConfig>(SETTING) ?? configFromEnv(env);
}

export function saveProviderConfig(store: Store, c: Partial<ProviderConfig>): ProviderConfig {
  const v = validateConfig(c);
  store.setSetting(kindSetting(v.kind), { baseUrl: v.baseUrl, apiKey: v.apiKey, model: v.model });
  store.setSetting(SETTING, v);
  return v;
}

export function createProvider(store: Store, env: NodeJS.ProcessEnv = process.env, fetchImpl?: FetchLike): LLMProvider {
  const c = loadProviderConfig(store, env);
  return c ? new ConfigurableProvider(c, fetchImpl) : new RuleProvider();
}

/** AI SDK model for the configured endpoint. Any OpenAI-compatible base URL works, plus native Anthropic. */
export async function languageModelFor(c: ProviderConfig): Promise<import('ai').LanguageModel> {
  if (c.kind === 'anthropic') {
    const { createAnthropic } = await import('@ai-sdk/anthropic');
    return createAnthropic({ baseURL: c.baseUrl, apiKey: c.apiKey })(c.model);
  }
  const { createOpenAICompatible } = await import('@ai-sdk/openai-compatible');
  return createOpenAICompatible({ name: 'jini', baseURL: c.baseUrl, apiKey: c.apiKey }).chatModel(c.model);
}
