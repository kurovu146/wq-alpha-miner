import { logProviderUsage } from "../db/alphas.ts";
import { logger } from "../logger.ts";
import type { LLMProvider } from "./providers.ts";

const REQUEST_TIMEOUT_MS = 30_000;

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatOptions {
  temperature?: number;
  maxTokens?: number;
  /** If true, attempt to parse JSON from the response content */
  parseJson?: boolean;
}

export interface ChatResult {
  content: string;
  /** Populated if parseJson=true and parsing succeeded */
  parsed?: unknown;
  tokensIn: number;
  tokensOut: number;
}

interface OpenAIResponse {
  choices: Array<{ message: { content: string } }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
  };
}

/**
 * Send a chat completion request to any OpenAI-compatible provider.
 * Logs usage to the database on both success and failure.
 */
export async function chatCompletion(
  provider: LLMProvider,
  messages: ChatMessage[],
  opts: ChatOptions = {},
): Promise<ChatResult> {
  const { temperature = 0.7, maxTokens = 512, parseJson = false } = opts;
  const url = `${provider.baseUrl}/chat/completions`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let rawResponse: Response;
  try {
    rawResponse = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${provider.apiKey}`,
      },
      body: JSON.stringify({
        model: provider.model,
        messages,
        temperature,
        max_tokens: maxTokens,
      }),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timeoutId);
    const msg = err instanceof Error ? err.message : String(err);
    logProviderUsage({ provider: provider.id, model: provider.model, success: false, errorMessage: msg });
    throw new Error(`Provider ${provider.id} fetch error: ${msg}`);
  }

  clearTimeout(timeoutId);

  if (!rawResponse.ok) {
    const text = await rawResponse.text().catch(() => "");
    const msg = `HTTP ${rawResponse.status}: ${text.slice(0, 200)}`;
    logProviderUsage({ provider: provider.id, model: provider.model, success: false, errorMessage: msg });
    throw new Error(`Provider ${provider.id} error: ${msg}`);
  }

  const json = (await rawResponse.json()) as OpenAIResponse;
  const content = json.choices?.[0]?.message?.content ?? "";
  const tokensIn = json.usage?.prompt_tokens ?? 0;
  const tokensOut = json.usage?.completion_tokens ?? 0;

  logProviderUsage({
    provider: provider.id,
    model: provider.model,
    tokensIn,
    tokensOut,
    success: true,
  });

  logger.debug(`Provider ${provider.id}: ${tokensIn}in/${tokensOut}out tokens`);

  const result: ChatResult = { content, tokensIn, tokensOut };

  if (parseJson) {
    try {
      // Strip markdown code fences if present (some models wrap JSON in ```)
      const fenceMatch = content.match(/```(?:json)?\s*([\s\S]*?)```/);
      const raw = fenceMatch?.[1]?.trim() ?? content.trim();
      result.parsed = JSON.parse(raw);
    } catch {
      logger.debug(`Provider ${provider.id}: response is not JSON-parseable`);
    }
  }

  return result;
}
