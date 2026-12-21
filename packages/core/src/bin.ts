#!/usr/bin/env node
import { delimiter, join } from 'node:path';
import { Jini, defaultDbPath } from './orchestrator.js';
import { startServer } from './server.js';

const jini = new Jini({ streamReplies: true,
  dbPath: process.env.JINI_DB ?? (process.env.JINI_DATA_DIR ? join(process.env.JINI_DATA_DIR, 'jini.db') : defaultDbPath()),
  skillDirs: (process.env.JINI_SKILLS ?? '').split(delimiter).filter(Boolean)
});
const port = Number(process.env.JINI_PORT ?? 7777);
const srv = await startServer(jini, { port, host: '127.0.0.1' });
console.log(`jini-core listening on ws://${srv.host}:${srv.port}`);
console.log(`pairing token: ${srv.token}`);
console.log(`JINI_TOKEN=${srv.token}`);
console.log(`llm: ${jini.providerKind === 'llm' ? 'configured' : 'rule-based (no provider configured)'}`);

const stop = async () => {
  await srv.close();
  jini.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
