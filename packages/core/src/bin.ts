#!/usr/bin/env node
import { delimiter, join } from 'node:path';
import { Jini, defaultDbPath } from './orchestrator.js';
import { startServer } from './server.js';

const jini = new Jini({ streamReplies: true, background: true,
  dbPath: process.env.JINI_DB ?? (process.env.JINI_DATA_DIR ? join(process.env.JINI_DATA_DIR, 'jini.db') : defaultDbPath()),
  skillDirs: (process.env.JINI_SKILLS ?? '').split(delimiter).filter(Boolean)
});
const port = Number(process.env.JINI_PORT ?? 7777);
const srv = await startServer(jini, { port, host: '127.0.0.1' });
console.log(`jini-core listening on ws://${srv.host}:${srv.port}`);
console.log(`pairing token: ${srv.token}`);
console.log(`JINI_TOKEN=${srv.token}`);
console.log(`llm: ${jini.providerKind === 'llm' ? 'configured' : 'rule-based (no provider configured)'}`);

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  // Never hang on the way out: a stuck child process must not keep the port busy.
  setTimeout(() => process.exit(0), 4000).unref();
  await srv.close();
  jini.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
// The desktop app holds the other end of stdin. When it closes, crashes or is updated, the pipe
// closes too, and the core shuts down with its tunnel and MCP servers instead of being left behind.
if (process.env.JINI_PARENT_PIPE === '1') {
  process.stdin.resume();
  process.stdin.on('end', stop);
  process.stdin.on('close', stop);
  process.stdin.on('error', stop);
}
// One bad promise in a plugin or MCP server should cost that action, not the whole assistant.
process.on('unhandledRejection', (e) => console.error('unhandled rejection:', e));
