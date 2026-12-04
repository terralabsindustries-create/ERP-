/**
 * Matches of `query` in `items` by name, best first: names starting with it,
 * then a word starting with it, then containing it anywhere. All of them, in
 * that order (ties keep their original order). An empty query returns all.
 */
export function matchItems<T>(items: T[], query: string, nameOf: (item: T) => string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  const starts: T[] = [];
  const word: T[] = [];
  const contains: T[] = [];
  for (const item of items) {
    const name = (nameOf(item) || "").toLowerCase();
    const at = name.indexOf(q);
    if (at === 0) starts.push(item);
    else if (at > 0 && /[\s\-_/(]/.test(name[at - 1])) word.push(item);
    else if (at > 0) contains.push(item);
  }
  return [...starts, ...word, ...contains];
}
