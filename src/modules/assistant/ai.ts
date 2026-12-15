/**
 * Pluggable AI. Nothing in the assistant needs it: everything works with the rule-based
 * understanding in intents.ts. A paid or hosted AI service must only be added with Arwa's approval.
 * Later features (message assistant: explain / translate / suggest reply) will use this interface.
 */
export interface AiProvider {
  readonly name: string;
  readonly available: boolean;
  /** Returns the model's answer, or null if no AI is configured. */
  complete(prompt: string): Promise<string | null>;
}

export const noAi: AiProvider = {
  name: "none",
  available: false,
  complete: async () => null,
};

export function createAiProvider(name: string | undefined): AiProvider {
  const n = (name ?? "none").trim().toLowerCase();
  if (n === "none" || n === "") return noAi;
  throw new Error(`AI_PROVIDER "${n}" is not supported yet. Use "none" (default).`);
}
