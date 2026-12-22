/**
 * A short version of a reply for reading aloud. No model is asked: headings, tables, code and link
 * addresses go, and the first sentences stay.
 */
export function spoken(text: string, max = 240): string {
  const plain = text
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/^\s*\|.*\|\s*$/gm, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s+(.*)$/gm, '$1.')
    .replace(/^\s*([-*+]|\d+[.)])\s+(.*?)[.;]?\s*$/gm, '$2.')
    .replace(/[*_`~>|]+/g, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\s+/g, ' ')
    .replace(/([.!?:])\s*\./g, '$1')
    .trim();
  if (plain.length <= max) return plain;
  let out = '';
  for (const s of plain.match(/[^.!?।]+[.!?।]+(?=\s|$)|\S[^.!?।]*$/g) ?? [plain]) {
    if (out && out.length + s.length > max) break;
    out += s;
    if (out.length >= max * 0.6) break;
  }
  if (out.length > max) out = `${out.slice(0, max).replace(/\s+\S*$/, '')}…`;
  return out.trim();
}
