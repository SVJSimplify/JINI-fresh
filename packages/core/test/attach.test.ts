import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { MockLanguageModelV4 } from 'ai/test';
import { Attachments, MAX_FILE } from '../src/attach.js';
import { Jini } from '../src/orchestrator.js';

const dir = () => mkdtempSync(join(tmpdir(), 'attach-'));
const open: Jini[] = [];
afterEach(() => open.splice(0).forEach((j) => j.close()));
type Asked = { prompt: { role: string; content: unknown }[] };
const make = (answer: (q: Asked, n: number) => object | string) => {
  const asked: Asked[] = [];
  const model = new MockLanguageModelV4({
    doGenerate: (async (q: Asked) => {
      asked.push(q);
      const a = answer(q, asked.length);
      return { content: [typeof a === 'string' ? { type: 'text', text: a } : a], finishReason: { unified: typeof a === 'string' ? 'stop' : 'tool-calls' }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, warnings: [] };
    }) as never
  });
  const d = dir();
  const j = new Jini({ dbPath: ':memory:', dataDir: d, env: { HOME: d }, model, launcher: async () => undefined, learnAfterMs: 1e9, approver: async () => false });
  open.push(j);
  return { j, asked, last: () => JSON.stringify(asked.at(-1)!.prompt.at(-1)) };
};

/** The smallest PDF with one line of text in it. */
function pdf(text: string): Uint8Array {
  const stream = `BT /F1 24 Tf 72 700 Td (${text}) Tj ET`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n';
  const at = objs.map((o, i) => {
    const pos = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return pos;
  });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return strToU8(out);
}

describe('what is in a file', () => {
  it.each<[string, () => Uint8Array, string]>([
    ['note.md', () => strToU8('# Goa\nFriday 6 am'), 'Friday 6 am'],
    ['main.rs', () => strToU8('fn main() {}'), 'fn main'],
    ['ticket.pdf', () => pdf('Night train to Goa'), 'Night train to Goa'],
    ['letter.docx', () => zipSync({ 'word/document.xml': strToU8('<w:p><w:r><w:t>Dear</w:t></w:r><w:r><w:t xml:space="preserve"> Meera &amp; Ravi</w:t></w:r></w:p><w:p><w:r><w:t>Bye</w:t></w:r></w:p>') }), 'Dear Meera & Ravi\nBye'],
    ['talk.pptx', () => zipSync({ 'ppt/slides/slide2.xml': strToU8('<a:p><a:r><a:t>Second</a:t></a:r></a:p>'), 'ppt/slides/slide1.xml': strToU8('<a:p><a:r><a:t>First</a:t></a:r></a:p>') }), 'Slide 1\nFirst\n\nSlide 2\nSecond'],
    ['rent.xlsx', () => zipSync({ 'xl/sharedStrings.xml': strToU8('<sst><si><t>Rent</t></si></sst>'), 'xl/worksheets/sheet1.xml': strToU8('<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>12000</v></c></row></sheetData>') }), 'Rent,12000']
  ])('%s', async (name, data, want) => {
    const a = new Attachments(dir());
    const f = await a.add(name, data());
    expect(f.kind).toBe('text');
    expect(a.words([f])).toContain(want);
  });

  it('says so when there is no text, takes no path from a name, and has a limit', async () => {
    const a = new Attachments(dir());
    const f = await a.add('..\\..\\evil/../song.mp3', new Uint8Array([1, 0, 0, 2]));
    expect(f).toMatchObject({ name: 'song.mp3', kind: 'other' });
    expect(a.words([f])).toMatch(/no text in it/);
    expect(a.get('../../etc')).toBeUndefined();
    await expect(a.add('big.txt', new Uint8Array(MAX_FILE + 1))).rejects.toThrow(/10 MB/);
    await expect(a.add('broken.pdf', strToU8('not a pdf'))).resolves.toMatchObject({ kind: 'other' });
  });
});

describe('a file in a chat', () => {
  it('goes with its message, is not taken for the user\'s words, and is known later on', async () => {
    const { j, asked, last } = make(() => 'It leaves on Friday.');
    const f = await j.attached.add('Goa.md', strToU8('The train leaves on Friday'));
    j.newSession();
    await j.handle('when does it leave?', { files: [f.id] });
    expect(last()).toContain('The train leaves on Friday');
    const sid = j.currentSession().id;
    expect(j.sessions.messages(sid)[0]!.parts).toEqual([{ type: 'text', text: 'when does it leave?' }, expect.objectContaining({ type: 'file', name: 'Goa.md' })]);
    await j.handle('and is that a weekday?');
    expect(JSON.stringify(asked.at(-1)!.prompt)).toMatch(/attached .*Goa\.md.*read_file with path/);
    j.deleteSession(sid);
    expect(existsSync(join(j.attached.dir, f.id))).toBe(false);
  });

  it('long ones can be read on without a question, and nothing else in Jini\'s data can', async () => {
    const { j } = make(() => 'ok');
    const f = await j.attached.add('long.txt', strToU8(`${'a line\n'.repeat(4000)}THE END`));
    expect(j.attached.words([f])).not.toContain('THE END');
    const read = (path: string) => j.tools.call('read_file', { path }, { signal: new AbortController().signal, actor: 'jini', origin: 'user' });
    expect((await read(join(j.attached.dir, f.id, 'text.txt'))).status).toBe('ok');
    expect((await read(join(j.attached.dir, f.id, 'about.json'))).status).not.toBe('ok');
  });

  it('a model that sees gets the picture, one that does not says so', async () => {
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);
    const sees = make(() => 'A cat.');
    const a = await sees.j.attached.add('cat.png', png);
    expect((await sees.j.handle('what is this?', { files: [a.id] })).reply).toBe('A cat.');
    expect(sees.last()).toContain('image/png');
    const blind = make((q) => {
      if (JSON.stringify(q.prompt.at(-1)).includes('image/png')) throw Object.assign(new Error('No endpoints found that support image input'), { statusCode: 404 });
      return 'This model cannot see pictures. Pick another one in Settings.';
    });
    const b = await blind.j.attached.add('cat.png', png);
    expect((await blind.j.handle('what is this?', { files: [b.id] })).reply).toMatch(/cannot see pictures/);
  });
});
