export interface ParsedNote {
  text: string;
  /** null = no #category given */
  category: string | null;
}

const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

export function extractCategory(input: string): { category: string | null; rest: string } {
  const tag = input.match(/(^|\s)#([\p{L}\p{N}_-]{1,24})/u);
  if (!tag) return { category: null, rest: input };
  return { category: tag[2]!.toLowerCase(), rest: input.replace(tag[0], " ").replace(/\s+/g, " ").trim() };
}

/**
 * "Remember that I want to learn Redis Streams" -> "I want to learn Redis Streams"
 * "Save this idea for my next project"          -> category "ideas", "Idea for my next project"
 */
export function parseNote(input: string): ParsedNote | null {
  const { category: tag, rest } = extractCategory(input.trim());
  let text = rest;
  let category = tag;

  const idea = text.match(/^\s*(?:please\s+)?save\s+(?:this|that|an?)?\s*(idea|thought|note|link|quote)\b[:,]?\s*(.*)$/is);
  if (idea) {
    const kind = idea[1]!.toLowerCase();
    const remainder = idea[2]!.trim();
    category ??= kind === "idea" ? "ideas" : kind === "link" ? "links" : kind === "quote" ? "quotes" : null;
    text = /^(for|about|on)\b/i.test(remainder) ? `${cap(kind)} ${remainder}` : remainder;
  } else {
    text = text.replace(/^\s*(?:please\s+)?(?:remember(?:\s+that)?|note\s+that|note\s+down|make\s+a\s+note(?:\s+that|\s+of)?|note|save(?:\s+that)?)\b[:,]?\s*/i, "");
  }
  text = text.replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, "").trim();
  if (!text) return null;
  return { text: cap(text), category };
}

/** True for sentences that mean "store this as a note". */
export const NOTE_INTENT = /^\s*(please\s+)?(remember(\s+that)?\b|note\s+(that|down)\b|make\s+a\s+note\b|save\s+(this|that|an?)?\s*(idea|thought|note|link|quote)\b)/i;
