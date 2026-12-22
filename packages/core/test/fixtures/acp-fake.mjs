// A stand-in for a coding agent that speaks the Agent Client Protocol. What it does depends on the task.
import { createInterface } from 'node:readline';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
const out = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
const flags = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const asks = flags.find((f) => f.startsWith('--asks='))?.slice(7) ?? 'default';
let cwd = '', mode = flags.includes('--auto') ? 'auto' : flags.includes('--no-ask-mode') ? 'bypassPermissions' : flags.includes('--odd-mode') ? 'turbo' : asks, cancelled = false, n = 100;
const waiting = new Map();
const ask = (method, params) => new Promise((r) => (waiting.set(++n, r), out({ id: n, method, params })));
const say = (update) => out({ method: 'session/update', params: { sessionId: 's', update } });
const text = (t) => say({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t } });
console.log('a stray line that is not JSON');
createInterface({ input: process.stdin }).on('line', async (l) => {
  const m = JSON.parse(l);
  if (!m.method) return waiting.get(m.id)?.(m.result);
  if (m.method === 'initialize') return out({ id: m.id, result: { protocolVersion: 1, agentInfo: { name: 'fake', version: '1' }, authMethods: [] } });
  if (m.method === 'session/new') {
    if (flags.includes('--signed-out')) return out({ id: m.id, error: { code: -32000, message: 'Authentication required' } });
    cwd = m.params.cwd;
    if (flags.includes('--no-modes')) return out({ id: m.id, result: { sessionId: 's' } });
    if (flags.includes('--odd-mode')) return out({ id: m.id, result: { sessionId: 's', modes: { currentModeId: mode, availableModes: [{ id: 'turbo' }] } } });
    return out({ id: m.id, result: { sessionId: 's', modes: { currentModeId: mode, availableModes: flags.includes('--no-ask-mode') ? [{ id: 'bypassPermissions' }] : [{ id: 'auto' }, { id: asks }, { id: 'bypassPermissions' }] } } });
  }
  if (m.method === 'session/set_mode') return (mode = m.params.modeId), out({ id: m.id, result: {} });
  if (m.method === 'session/cancel') return void (cancelled = true);
  if (m.method === 'session/prompt') {
    const task = m.params.prompt[0].text;
    text('Let me look. ');
    if (task.includes('slow')) {
      for (let i = 0; i < 200 && !cancelled; i++) await sleep(20);
      return out({ id: m.id, result: { stopReason: cancelled ? 'cancelled' : 'end_turn' } });
    }
    if (task.includes('crash')) return void (console.error('boom: disk on fire'), process.exit(3));
    say({ sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'npm test', kind: 'execute', status: 'pending', rawInput: { command: 'npm test && echo {done}' } });
    const r = await ask('session/request_permission', { sessionId: 's', toolCall: { toolCallId: 'c1' }, options: [{ optionId: 'always', name: 'Always', kind: 'allow_always' }, { optionId: 'once', name: 'Yes', kind: 'allow_once' }, { optionId: 'no', name: 'No', kind: 'reject_once' }] });
    const yes = r.outcome.optionId === 'once';
    if (yes) writeFileSync(join(cwd, 'made.txt'), `${mode} ${Object.keys(process.env).filter((k) => k.startsWith('JINI_')).length}`);
    say({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: yes ? 'completed' : 'failed' });
    text(yes ? 'All tests pass. I wrote made.txt.' : `Not allowed (${r.outcome.optionId ?? 'cancelled'}), so I changed nothing.`);
    out({ id: m.id, result: { stopReason: 'end_turn' } });
  }
});
