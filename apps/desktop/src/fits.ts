const fold = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\b(the|a|an|jini s?|jini|genie|my|your)\b/g, " ").replace(/\s+/g, " ").trim();

/** How well a name fits what was said: 3 the same, 2 begins like it or has it as whole words, 1 has all the words. */
export function fits(name: string, said: string): number {
  const [n, s] = [fold(name), fold(said)];
  if (!n || !s) return 0;
  if (n === s) return 3;
  if (n.startsWith(`${s} `) || ` ${n} `.includes(` ${s} `)) return 2;
  // "Listen for Hey Jini" and "listening for hey jini".
  const words = s.split(" ").filter((w) => w.length > 2 && !/^(for|and|with|when|that)$/.test(w));
  return words.length > 1 && words.every((w) => n.split(" ").some((x) => x === w || (w.length > 4 && x.length > 3 && (x.startsWith(w.slice(0, -2)) || w.startsWith(x))))) ? 1 : 0;
}
