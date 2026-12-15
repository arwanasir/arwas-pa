const STOPWORDS = new Set(
  "a an the and or of to in on at for with about that this these those is are was were be been i me my mine we you it its what which who when where how did do does have has had show find search saved save mentioned want wanted notes note entries entry journal".split(" "),
);

/** Words worth searching for in a natural question ("What was that project idea I mentioned?" -> project, idea). */
export function searchTerms(input: string): string[] {
  const words = input.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(words.filter((w) => !STOPWORDS.has(w) && w.length > 1))];
}

/** Builds a safe FTS5 query: every term as a prefix match; AND (strict) or OR (loose). */
export function matchQuery(terms: string[], mode: "and" | "or"): string {
  return terms.map((t) => `"${t.replace(/"/g, "")}"*`).join(mode === "and" ? " " : " OR ");
}
