/**
 * Pluggable AI. Nothing in the assistant needs it except the message helper (explain / translate /
 * suggest reply / rewrite). The default is "none". A paid or hosted AI service is only used if Arwa
 * sets it up herself in .env; I never add one without asking.
 *
 * Providers:
 *  - ollama: runs on your own computer. Free, private, nothing leaves the machine.
 *  - openai-compatible: any service that speaks the common "chat/completions" format (hosted or local,
 *    e.g. LM Studio). A non-local address needs AI_CLOUD_OK=yes, because your messages would leave your computer.
 */
export interface AiOptions {
  system?: string;
  maxTokens?: number;
}

export interface AiProvider {
  readonly name: string;
  readonly available: boolean;
  /** Returns the model's answer, or null if no AI is configured. Throws a short readable Error if the AI fails. */
  complete(prompt: string, opts?: AiOptions): Promise<string | null>;
}

export interface AiConfig {
  provider: string;
  model: string;
  baseUrl: string;
  apiKey: string;
  cloudOk: boolean;
}

export const noAi: AiProvider = {
  name: "none",
  available: false,
  complete: async () => null,
};

const TIMEOUT_MS = 90_000; // local models can be slow on a laptop
const DEFAULT_OLLAMA_URL = "http://localhost:11434";
const DEFAULT_OLLAMA_MODEL = "qwen2.5:3b"; // small, understands Arabic and English; qwen2.5:7b is better if your computer can run it

export const isLocalUrl = (url: string): boolean => {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h === "::1" || h.endsWith(".localhost");
  } catch {
    return false;
  }
};

async function postJson(url: string, body: unknown, headers: Record<string, string>): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    const n = e instanceof Error ? e.name : "";
    if (n === "TimeoutError" || n === "AbortError") throw new Error("the AI took too long to answer");
    throw new Error("I couldn't reach the AI service (is it running?)");
  }
  if (!res.ok) throw new Error(`the AI service answered with an error (HTTP ${res.status})`);
  try {
    return await res.json();
  } catch {
    throw new Error("the AI service sent something I couldn't read");
  }
}

const messages = (prompt: string, system?: string) => [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: prompt }];

function ollama(c: AiConfig): AiProvider {
  const base = (c.baseUrl || DEFAULT_OLLAMA_URL).replace(/\/+$/, "");
  if (!isLocalUrl(base) && !c.cloudOk) throw new Error(cloudError("ollama", base));
  const model = c.model || DEFAULT_OLLAMA_MODEL;
  return {
    name: `ollama (${model})`,
    available: true,
    async complete(prompt, opts) {
      const out = (await postJson(`${base}/api/chat`, { model, messages: messages(prompt, opts?.system), stream: false, options: { num_predict: opts?.maxTokens ?? 600 } }, {})) as {
        message?: { content?: string };
      };
      const text = out.message?.content?.trim();
      if (!text) throw new Error("the AI sent an empty answer");
      return text;
    },
  };
}

function openAiCompatible(c: AiConfig): AiProvider {
  if (!c.baseUrl) throw new Error("AI_BASE_URL is required for AI_PROVIDER=openai-compatible (for example http://localhost:1234/v1).");
  if (!c.model) throw new Error("AI_MODEL is required for AI_PROVIDER=openai-compatible.");
  const base = c.baseUrl.replace(/\/+$/, "");
  if (!isLocalUrl(base) && !c.cloudOk) throw new Error(cloudError("openai-compatible", base));
  return {
    name: `openai-compatible (${c.model})`,
    available: true,
    async complete(prompt, opts) {
      const out = (await postJson(
        `${base}/chat/completions`,
        { model: c.model, messages: messages(prompt, opts?.system), max_tokens: opts?.maxTokens ?? 600 },
        c.apiKey ? { authorization: `Bearer ${c.apiKey}` } : {},
      )) as { choices?: { message?: { content?: string } }[] };
      const text = out.choices?.[0]?.message?.content?.trim();
      if (!text) throw new Error("the AI sent an empty answer");
      return text;
    },
  };
}

const cloudError = (provider: string, base: string) =>
  `AI_PROVIDER=${provider} points to ${new URL(base).host}, which is not on your computer. ` +
  "The messages you ask me to work on would be sent there. If you are happy with that, add AI_CLOUD_OK=yes to .env.";

export function createAiProvider(config?: Partial<AiConfig>): AiProvider {
  const name = (config?.provider ?? "none").trim().toLowerCase();
  const c: AiConfig = { provider: name, model: config?.model ?? "", baseUrl: config?.baseUrl ?? "", apiKey: config?.apiKey ?? "", cloudOk: config?.cloudOk ?? false };
  if (name === "none" || name === "") return noAi;
  if (name === "ollama") return ollama(c);
  if (name === "openai-compatible") return openAiCompatible(c);
  throw new Error(`AI_PROVIDER "${name}" is not supported. Use none (default), ollama or openai-compatible.`);
}
