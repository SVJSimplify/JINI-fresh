#!/usr/bin/env node
// Stand-in for Freefall.exe: `--brain-subprocess mcp --http 127.0.0.1:PORT`, bearer token from FREEFALL_MCP_TOKEN.
import { createServer } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
const [host, port] = process.argv[process.argv.indexOf('--http') + 1].split(':');
const token = process.env.FREEFALL_MCP_TOKEN;
const provider = process.env.FREEFALL_PROVIDER;
createServer(async (req, res) => {
  if (req.headers.authorization !== `Bearer ${token}`) return res.writeHead(401).end();
  const s = new McpServer({ name: 'freefall', version: '1.0.0' });
  s.tool('freefall_observe', {}, async () => ({ content: [{ type: 'text', text: `screen ok via ${provider}` }] }));
  s.tool('freefall_act', { lines: z.array(z.string()) }, async ({ lines }) => ({ content: [{ type: 'text', text: lines.join(';') }] }));
  s.tool('freefall_run_task', { text: z.string(), mode: z.string().optional() }, async ({ mode }) => ({ content: [{ type: 'text', text: JSON.stringify({ task_id: 7, mode }) }] }));
  s.tool('freefall_task_status', { id: z.number() }, async ({ id }) => ({ content: [{ type: 'text', text: JSON.stringify({ id, outcome: 'completed', notes: `paused the video (${process.env.FREEFALL_DRIVE_ALLOWED === '1' ? 'drive allowed' : 'no drive'})` }) }] }));
  s.tool('freefall_stop', {}, async () => ({ content: [{ type: 'text', text: '{}' }] }));
  const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => void t.close());
  await s.connect(t);
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => void t.handleRequest(req, res, body ? JSON.parse(body) : undefined));
}).listen(Number(port), host);
