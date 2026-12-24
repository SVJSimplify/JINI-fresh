import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod/v4';
import { defineTool, notPossible, ok, type ToolDef } from './types.js';

/** Outputs larger than this are stored and replaced by a short reference. */
export const OFFLOAD_THRESHOLD = 4000;
/** Even a model that can read a library gets lost in one that is handed to it in a single piece. */
const MOST = 60000;
const CHUNK = 800;
const PREVIEW = 1500;
const KEEP_DAYS = 7;

export interface OffloadedRef {
  ref: string;
  tool: string;
  chars: number;
  preview: string;
  how_to_read_more: string;
}

/**
 * Keeps large tool outputs out of the model's context. The full text goes into SQLite
 * (chunked, full-text indexed); the model gets the first part with a reference and can pull
 * the parts it needs with the result_query tool.
 */
export class ToolOutputStore {
  private whole = OFFLOAD_THRESHOLD;
  private preview = PREVIEW;

  /** A model that can read a lot gets a lot. With little room, large results are only shown in part. */
  fit(context: number): void {
    // About a twelfth of what the model can read, in characters.
    this.whole = Math.round(Math.min(MOST, Math.max(OFFLOAD_THRESHOLD, context * 0.3)));
    this.preview = Math.max(PREVIEW, Math.round(this.whole * 0.6));
  }

  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS tool_outputs (ref TEXT PRIMARY KEY, tool TEXT NOT NULL, created INTEGER NOT NULL, body TEXT NOT NULL);
      CREATE VIRTUAL TABLE IF NOT EXISTS tool_output_chunks USING fts5(ref UNINDEXED, idx UNINDEXED, body);
    `);
    this.prune();
  }

  /** Returns the data unchanged when small, or a reference when large. */
  offload(tool: string, data: unknown): unknown {
    if (data === undefined) return undefined;
    const text = typeof data === 'string' ? data : JSON.stringify(data, null, 1);
    if (text === undefined || text.length <= this.whole) return data;
    const ref = `out_${randomBytes(5).toString('hex')}`;
    this.db.prepare('INSERT INTO tool_outputs (ref, tool, created, body) VALUES (?, ?, ?, ?)').run(ref, tool, Date.now(), text);
    const ins = this.db.prepare('INSERT INTO tool_output_chunks (ref, idx, body) VALUES (?, ?, ?)');
    for (let i = 0, n = 0; i < text.length; i += CHUNK, n++) ins.run(ref, n, text.slice(i, i + CHUNK));
    const out: OffloadedRef = {
      ref,
      tool,
      chars: text.length,
      preview: text.slice(0, this.preview),
      how_to_read_more: `Call result_query with ref "${ref}" and a search phrase, or with offset to read a range.`
    };
    return out;
  }

  search(ref: string, query: string, limit = 5): { chunk: number; text: string }[] {
    const terms = query.match(/[\p{L}\p{N}_]+/gu)?.map((t) => `"${t}"`).join(' OR ');
    if (!terms) return [];
    const rows = this.db
      .prepare('SELECT idx, body FROM tool_output_chunks WHERE tool_output_chunks MATCH ? AND ref = ? ORDER BY bm25(tool_output_chunks) LIMIT ?')
      .all(terms, ref, limit) as { idx: number; body: string }[];
    return rows.map((r) => ({ chunk: Number(r.idx), text: r.body }));
  }

  slice(ref: string, offset: number, length: number): { text: string; total: number } | undefined {
    const r = this.db.prepare('SELECT body FROM tool_outputs WHERE ref = ?').get(ref) as { body: string } | undefined;
    return r ? { text: r.body.slice(offset, offset + length), total: r.body.length } : undefined;
  }

  has(ref: string): boolean {
    return this.db.prepare('SELECT 1 FROM tool_outputs WHERE ref = ?').get(ref) !== undefined;
  }

  prune(now = Date.now()): void {
    const cutoff = now - KEEP_DAYS * 86400000;
    const old = this.db.prepare('SELECT ref FROM tool_outputs WHERE created < ?').all(cutoff) as { ref: string }[];
    for (const { ref } of old) {
      this.db.prepare('DELETE FROM tool_output_chunks WHERE ref = ?').run(ref);
      this.db.prepare('DELETE FROM tool_outputs WHERE ref = ?').run(ref);
    }
  }
}

export function resultQueryTool(store: ToolOutputStore): ToolDef {
  return defineTool({
    name: 'result_query',
    summary: 'Read more of a large tool result that was stored instead of shown in full.',
    doc: 'Large outputs come back as {ref, preview}. Pass the ref with a search phrase to get the matching parts, or with offset (and length) to read a range in order.',
    args: z
      .object({
        ref: z.string().regex(/^out_[0-9a-f]{10}$/),
        query: z.string().min(1).max(200).optional(),
        offset: z.number().int().min(0).optional(),
        length: z.number().int().min(100).max(20000).default(6000)
      })
      .strict()
      .refine((a) => a.query !== undefined || a.offset !== undefined, { message: 'give query or offset' }),
    examples: [
      { say: 'find the price in that page', call: { ref: 'out_0a1b2c3d4e', query: 'price' } },
      { say: 'read the next part', call: { ref: 'out_0a1b2c3d4e', offset: 6000 } }
    ],
    risk: 'automatic',
    async run({ ref, query, offset, length }) {
      if (!store.has(ref)) return notPossible(`No stored result ${ref}. It may have expired.`);
      if (query !== undefined) {
        const hits = store.search(ref, query);
        return hits.length ? ok(`Found ${hits.length} matching parts.`, hits) : notPossible(`Nothing in ${ref} matches "${query}".`);
      }
      const s = store.slice(ref, offset ?? 0, length)!;
      return ok(`Read characters ${offset}-${(offset ?? 0) + s.text.length} of ${s.total}.`, s.text);
    }
  });
}
