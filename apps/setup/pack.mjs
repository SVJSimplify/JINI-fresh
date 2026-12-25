// Puts the plain setup into the window around it: node pack.mjs <window.exe> <plain-setup.exe> <version> <folder that gets installed> <out.exe>
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [shell, plain, version, installed, out] = process.argv.slice(2);
const size = (p) => (statSync(p).isDirectory() ? readdirSync(p).reduce((n, f) => n + size(join(p, f)), 0) : statSync(p).size);
const body = readFileSync(plain);
const note = Buffer.from(JSON.stringify({ version, size: body.length, unpacked: size(installed) }));
const len = Buffer.alloc(8);
len.writeBigUInt64LE(BigInt(note.length));
writeFileSync(out, Buffer.concat([readFileSync(shell), body, note, len, Buffer.from('JINIPAK1')]));
console.log(`${out}: ${note}`);
