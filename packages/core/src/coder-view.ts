import type { AcpToolCall, AcpUpdate } from './acp.js';

/**
 * What a coding agent does, written the way a terminal shows it: its words, every command with what it printed,
 * and every change to a file line by line. Jini runs these agents without a screen of their own, so this is
 * where one can watch them.
 */
const C = { dim: '\u001b[90m', off: '\u001b[0m', bold: '\u001b[1m', green: '\u001b[32m', red: '\u001b[31m', yellow: '\u001b[33m', blue: '\u001b[36m' };
const MOST_LINES = 60;
const nl = (s: string) => s.replace(/\r\n?/g, '\n').replace(/\n/g, '\r\n');
/** Output may colour itself, but not move around, clear the screen or talk to the terminal. */
export const plain = (s: string) => s.replace(/\u001b\[[0-9;:]*m/g, (m) => m.replace('\u001b', '\u0001')).replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b\[[0-9;?<>=]*[ -/]*[@-~]|\u001b[@-Z\\-_]|[\u0000\u0002-\u0008\u000b\u000c\u000e-\u001f\u007f\u0080-\u009f]/g, '').replace(/\u0001/g, '\u001b');

interface Diff {
  path: string;
  oldText?: string | null;
  newText?: string;
}
type Meta = { claudeCode?: { toolName?: string; toolResponse?: { stdout?: string; stderr?: string } } };

export class CoderView {
  private readonly calls = new Map<string, AcpToolCall & { shown?: boolean; over?: boolean; printed?: string }>();
  /** Words are being written on this line right now. */
  private talking = false;
  private readonly t0 = Date.now();

  constructor(private readonly write: (s: string) => void) {}

  private line(s = ''): void {
    if (this.talking) this.write('\r\n');
    this.talking = false;
    this.write(`${s}${C.off}\r\n`);
  }

  begin(name: string, folder: string, task: string): void {
    this.line(`${C.bold}${name}${C.off}${C.dim}  ${plain(folder)}`);
    this.line(`${C.green}> ${C.off}${nl(plain(task.trim()))}`);
    this.line();
  }

  update(u: AcpUpdate): void {
    if (u.sessionUpdate === 'agent_message_chunk') {
      const text = plain(u.content?.text ?? '');
      if (!text) return;
      if (!this.talking) {
        if (!text.trim()) return;
        this.write(`${C.bold}●${C.off} ${nl(text.replace(/^\s+/, ''))}`);
      } else this.write(nl(text));
      this.talking = true;
    } else if (u.sessionUpdate === 'plan') {
      this.line(`${C.bold}● Plan`);
      for (const e of (u.entries ?? []).slice(0, 30)) this.line(e.status === 'completed' ? `  ${C.green}✓${C.dim} ${plain(e.content)}` : e.status === 'in_progress' ? `  ${C.yellow}›${C.off} ${plain(e.content)}` : `  ${C.dim}·${C.off} ${plain(e.content)}`);
    } else if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') this.tool(u);
  }

  private tool(u: AcpUpdate): void {
    const id = u.toolCallId ?? '';
    const had = this.calls.get(id);
    const now = { ...had, ...Object.fromEntries(Object.entries(u).filter(([, v]) => v !== undefined)) } as AcpToolCall & { shown?: boolean; over?: boolean; printed?: string };
    // Details come a moment after the call itself, and an empty update does not take them away again.
    if (had?.rawInput && !Object.keys((u.rawInput as object) ?? {}).length) now.rawInput = had.rawInput;
    if (had?.content?.length && !u.content?.length) now.content = had.content;
    const said = (u._meta as Meta | undefined)?.claudeCode?.toolResponse;
    if (said && (said.stdout || said.stderr)) now.printed = [said.stdout, said.stderr].filter(Boolean).join('\n');
    this.calls.set(id, now);
    const over = now.status === 'completed' || now.status === 'failed';
    if (!now.shown && (Object.keys((now.rawInput as object) ?? {}).length || over || now.status === 'in_progress')) this.head(now);
    if (over && !now.over) this.end(now);
  }

  private head(c: AcpToolCall & { shown?: boolean }): void {
    c.shown = true;
    const input = (c.rawInput ?? {}) as Record<string, unknown>;
    const command = Array.isArray(input.command) ? input.command.join(' ') : input.command;
    if (c.kind === 'execute' && typeof command === 'string') this.line(`${C.blue}$${C.off} ${nl(plain(command.slice(0, 4000)))}`);
    else this.line(`${C.blue}●${C.off} ${nl(plain((c.title ?? c.kind ?? 'Working').slice(0, 600)))}`);
    for (const d of diffs(c)) this.diff(d);
  }

  private end(c: AcpToolCall & { over?: boolean; printed?: string }): void {
    c.over = true;
    if (c.kind === 'edit' && c.status !== 'failed') return this.line();
    const text = plain(c.printed ?? printedIn(c)).replace(/^```\w*\n|\n?```\s*$/g, '').replace(/\s+$/, '');
    const all = text ? text.split(/\r?\n/) : [];
    for (const l of all.slice(0, MOST_LINES)) this.line(`  ${c.status === 'failed' ? C.red : C.dim}${l.slice(0, 2000)}`);
    if (all.length > MOST_LINES) this.line(`  ${C.dim}… ${all.length - MOST_LINES} more lines`);
    if (!all.length) this.line(`  ${c.status === 'failed' ? `${C.red}That did not work` : `${C.dim}Done`}`);
    this.line();
  }

  private diff(d: Diff): void {
    const [a, b] = [(d.oldText ?? '').split('\n'), (d.newText ?? '').split('\n')];
    // What is the same at the beginning and the end is not the change.
    let from = 0;
    while (d.oldText != null && from < Math.min(a.length, b.length) && a[from] === b[from]) from++;
    let to = 0;
    while (d.oldText != null && to < Math.min(a.length, b.length) - from && a[a.length - 1 - to] === b[b.length - 1 - to]) to++;
    const put = (lines: string[], sign: string, colour: string) => {
      for (const l of lines.slice(0, MOST_LINES)) this.line(`  ${colour}${sign} ${plain(l).slice(0, 2000)}`);
      if (lines.length > MOST_LINES) this.line(`  ${C.dim}… ${lines.length - MOST_LINES} more lines`);
    };
    if (d.oldText) put(a.slice(from, a.length - to), '-', C.red);
    put(b.slice(from, b.length - to), '+', C.green);
  }

  asks(what: string): void {
    this.line(`${C.yellow}? Waiting for your OK in Jini:${C.off} ${nl(plain(what))}`);
  }
  answered(yes: boolean): void {
    this.line(yes ? `  ${C.green}You allowed it` : `  ${C.red}You said no`);
  }

  finish(status: 'done' | 'failed' | 'stopped', why = ''): void {
    const s = Math.round((Date.now() - this.t0) / 1000);
    this.line();
    this.line(status === 'done' ? `${C.green}✓ Finished${C.dim} after ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${C.red}✗ ${status === 'stopped' ? 'Stopped' : 'It did not work'}${C.dim}${why ? `  ${nl(plain(why.slice(0, 600)))}` : ''}`);
    this.line();
  }
}

const diffs = (c: AcpToolCall): Diff[] => ((c.content ?? []) as (Diff & { type?: string })[]).filter((x) => x?.type === 'diff' && typeof x.path === 'string');
function printedIn(c: AcpToolCall): string {
  const raw = (c as { rawOutput?: unknown }).rawOutput;
  if (typeof raw === 'string') return raw;
  const o = raw as { formatted_output?: unknown; output?: unknown; stdout?: unknown } | undefined;
  const from = [o?.formatted_output, o?.output, o?.stdout].find((x) => typeof x === 'string');
  if (typeof from === 'string') return from;
  return ((c.content ?? []) as { content?: { text?: string } }[]).map((x) => x?.content?.text ?? '').filter(Boolean).join('\n');
}
